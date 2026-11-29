const pool = require("../config/database");
const notificationRepository = require("./notification.repository");

class SupportRepository {
  constructor() {
    this.schemaReady = null;
  }

  async ensureTables() {
    if (!this.schemaReady) {
      this.schemaReady = pool.query(`
        CREATE TABLE IF NOT EXISTS support_tickets (
          id BIGSERIAL PRIMARY KEY,
          user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          subject VARCHAR(120) NOT NULL,
          category VARCHAR(40) NOT NULL,
          status VARCHAR(24) NOT NULL DEFAULT 'open'
            CHECK (status IN ('open', 'waiting_user', 'resolved', 'closed')),
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          last_message_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_support_tickets_user_updated
          ON support_tickets(user_id, last_message_at DESC);
        CREATE INDEX IF NOT EXISTS idx_support_tickets_status_updated
          ON support_tickets(status, last_message_at DESC);

        CREATE TABLE IF NOT EXISTS support_messages (
          id BIGSERIAL PRIMARY KEY,
          ticket_id BIGINT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
          sender_type VARCHAR(10) NOT NULL CHECK (sender_type IN ('user', 'admin')),
          sender_id INT,
          sender_name VARCHAR(160) NOT NULL,
          message TEXT NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          read_at TIMESTAMP WITH TIME ZONE
        );
        CREATE INDEX IF NOT EXISTS idx_support_messages_ticket
          ON support_messages(ticket_id, created_at, id);
        CREATE INDEX IF NOT EXISTS idx_support_messages_unread
          ON support_messages(ticket_id, sender_type, read_at);
      `).catch((err) => {
        this.schemaReady = null;
        throw err;
      });
    }
    await this.schemaReady;
  }

  async createTicket(userId, subject, category, message, senderName) {
    await this.ensureTables();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const ticketResult = await client.query(
        `INSERT INTO support_tickets (user_id, subject, category)
         VALUES ($1, $2, $3)
         RETURNING id, user_id, subject, category, status, created_at, updated_at, last_message_at`,
        [userId, subject, category]
      );
      const ticket = ticketResult.rows[0];
      const messageResult = await client.query(
        `INSERT INTO support_messages (ticket_id, sender_type, sender_id, sender_name, message)
         VALUES ($1, 'user', $2, $3, $4)
         RETURNING id, ticket_id, sender_type, sender_id, sender_name, message, created_at, read_at`,
        [ticket.id, userId, senderName, message]
      );
      await client.query("COMMIT");
      return { ticket, message: messageResult.rows[0] };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async listUserTickets(userId) {
    await this.ensureTables();
    const [rows] = await pool.execute(
      `SELECT t.id, t.subject, t.category, t.status, t.created_at, t.updated_at, t.last_message_at,
              (SELECT count(*)::int FROM support_messages m
               WHERE m.ticket_id = t.id AND m.sender_type = 'admin' AND m.read_at IS NULL) AS unread_count,
              (SELECT m.message FROM support_messages m
               WHERE m.ticket_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message
       FROM support_tickets t
       WHERE t.user_id = $1
       ORDER BY t.last_message_at DESC, t.id DESC`,
      [userId]
    );
    return rows;
  }

  async getUserTicket(userId, ticketId) {
    await this.ensureTables();
    const [tickets] = await pool.execute(
      `SELECT id, user_id, subject, category, status, created_at, updated_at, last_message_at
       FROM support_tickets WHERE id = $1 AND user_id = $2`,
      [ticketId, userId]
    );
    if (!tickets[0]) return null;

    await pool.execute(
      `UPDATE support_messages SET read_at = CURRENT_TIMESTAMP
       WHERE ticket_id = $1 AND sender_type = 'admin' AND read_at IS NULL`,
      [ticketId]
    );
    const [messages] = await pool.execute(
      `SELECT id, ticket_id, sender_type, sender_id, sender_name, message, created_at
       FROM support_messages WHERE ticket_id = $1
       ORDER BY created_at ASC, id ASC`,
      [ticketId]
    );
    return { ticket: tickets[0], messages };
  }

  async addUserMessage(userId, ticketId, message, senderName) {
    await this.ensureTables();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const ticketResult = await client.query(
        `SELECT id, user_id, status FROM support_tickets WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [ticketId, userId]
      );
      const ticket = ticketResult.rows[0];
      if (!ticket) {
        await client.query("ROLLBACK");
        return { missing: true };
      }
      if (ticket.status === "closed") {
        await client.query("ROLLBACK");
        return { closed: true };
      }

      const messageResult = await client.query(
        `INSERT INTO support_messages (ticket_id, sender_type, sender_id, sender_name, message)
         VALUES ($1, 'user', $2, $3, $4)
         RETURNING id, ticket_id, sender_type, sender_id, sender_name, message, created_at`,
        [ticketId, userId, senderName, message]
      );
      const updatedTicket = await client.query(
        `UPDATE support_tickets SET status = 'open', updated_at = CURRENT_TIMESTAMP,
         last_message_at = CURRENT_TIMESTAMP WHERE id = $1
         RETURNING id, user_id, subject, category, status, last_message_at`,
        [ticketId]
      );
      await client.query("COMMIT");
      return { ticket: updatedTicket.rows[0], message: messageResult.rows[0] };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async listAdminTickets({ status, search }) {
    await this.ensureTables();
    const [rows] = await pool.execute(
      `SELECT t.id, t.user_id, t.subject, t.category, t.status, t.created_at, t.updated_at, t.last_message_at,
              u.first_name, u.last_name, u.phone, u.email,
              (SELECT count(*)::int FROM support_messages m
               WHERE m.ticket_id = t.id AND m.sender_type = 'user' AND m.read_at IS NULL) AS unread_count,
              (SELECT m.message FROM support_messages m
               WHERE m.ticket_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message
       FROM support_tickets t
       JOIN users u ON u.id = t.user_id
       WHERE ($1 = 'all' OR t.status = $1)
         AND ($2 = '' OR concat_ws(' ', u.first_name, u.last_name, u.phone, u.email, t.subject) ILIKE '%' || $2 || '%')
       ORDER BY t.last_message_at DESC, t.id DESC
       LIMIT 200`,
      [status, search]
    );
    return rows;
  }

  async getAdminTicket(ticketId) {
    await this.ensureTables();
    const [tickets] = await pool.execute(
      `SELECT t.id, t.user_id, t.subject, t.category, t.status, t.created_at, t.updated_at, t.last_message_at,
              u.first_name, u.last_name, u.phone, u.email
       FROM support_tickets t JOIN users u ON u.id = t.user_id
       WHERE t.id = $1`,
      [ticketId]
    );
    if (!tickets[0]) return null;

    await pool.execute(
      `UPDATE support_messages SET read_at = CURRENT_TIMESTAMP
       WHERE ticket_id = $1 AND sender_type = 'user' AND read_at IS NULL`,
      [ticketId]
    );
    const [messages] = await pool.execute(
      `SELECT id, ticket_id, sender_type, sender_id, sender_name, message, created_at
       FROM support_messages WHERE ticket_id = $1
       ORDER BY created_at ASC, id ASC`,
      [ticketId]
    );
    return { ticket: tickets[0], messages };
  }

  async addAdminMessage(ticketId, message, senderName) {
    await this.ensureTables();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const ticketResult = await client.query(
        `SELECT id, user_id, status FROM support_tickets WHERE id = $1 FOR UPDATE`,
        [ticketId]
      );
      const ticket = ticketResult.rows[0];
      if (!ticket) {
        await client.query("ROLLBACK");
        return null;
      }
      if (ticket.status === "closed") {
        await client.query("ROLLBACK");
        return { closed: true };
      }

      const messageResult = await client.query(
        `INSERT INTO support_messages (ticket_id, sender_type, sender_name, message)
         VALUES ($1, 'admin', $2, $3)
         RETURNING id, ticket_id, sender_type, sender_id, sender_name, message, created_at`,
        [ticketId, senderName, message]
      );
      const updatedTicket = await client.query(
        `UPDATE support_tickets SET status = 'waiting_user', updated_at = CURRENT_TIMESTAMP,
         last_message_at = CURRENT_TIMESTAMP WHERE id = $1
         RETURNING id, user_id, subject, category, status, last_message_at`,
        [ticketId]
      );
      // const notificationId = await notificationRepository.createNotificationInTransaction(
      //   client,
      //   null,
      //   ticket.user_id,
      //   "Support team replied",
      //   message.slice(0, 100),
      //   "support_reply",
      //   ticket.id
      // );
      if (!messageResult.rows[0] || !updatedTicket.rows[0]) {
        throw new Error("Admin support reply was not persisted");
      }
      await client.query("COMMIT");
      return {
        ticket: updatedTicket.rows[0],
        message: messageResult.rows[0]
        // notification_id: notificationId
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async updateTicketStatus(ticketId, status) {
    await this.ensureTables();
    const [rows] = await pool.execute(
      `UPDATE support_tickets SET status = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2
       RETURNING id, user_id, subject, category, status, updated_at, last_message_at`,
      [status, ticketId]
    );
    return rows[0] || null;
  }
}

module.exports = new SupportRepository();
