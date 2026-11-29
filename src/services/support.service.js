const supportRepository = require("../repositories/support.repository");
const notificationService = require("./notification.service");

const CATEGORIES = new Set(["account", "profile", "payments", "app_issue", "other"]);
const STATUSES = new Set(["open", "waiting_user", "resolved", "closed"]);

function positiveId(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeText(value, maxLength) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text && text.length <= maxLength ? text : null;
}

function displayName(user) {
  return [user.first_name, user.last_name].filter(Boolean).join(" ").trim() || "Member";
}

class SupportService {
  async createTicket(user, input = {}) {
    const subject = normalizeText(input.subject, 120);
    const message = normalizeText(input.message, 2000);
    const category = typeof input.category === "string" ? input.category.trim() : "";
    if (!subject) return { success: 0, status: 400, message: "Subject is required (up to 120 characters)" };
    if (!message) return { success: 0, status: 400, message: "Question is required (up to 1,000 characters)" };
    if (!CATEGORIES.has(category)) return { success: 0, status: 400, message: "Choose a valid support category" };

    const data = await supportRepository.createTicket(
      user.id,
      subject,
      category,
      message,
      displayName(user)
    );
    return { success: 1, message: "Support request submitted", data };
  }

  async listUserTickets(userId) {
    if (!positiveId(userId)) return { success: 0, status: 400, message: "Invalid user" };
    return { success: 1, data: { tickets: await supportRepository.listUserTickets(userId) } };
  }

  async getUserTicket(userId, ticketId) {
    const id = positiveId(ticketId);
    if (!id) return { success: 0, status: 400, message: "Invalid support request ID" };
    const data = await supportRepository.getUserTicket(userId, id);
    if (!data) return { success: 0, status: 404, message: "Support request not found" };
    return { success: 1, data };
  }

  async addUserMessage(user, ticketId, rawMessage) {
    const id = positiveId(ticketId);
    const message = normalizeText(rawMessage, 2000);
    if (!id) return { success: 0, status: 400, message: "Invalid support request ID" };
    if (!message) return { success: 0, status: 400, message: "Reply is required (up to 1,000 characters)" };

    const data = await supportRepository.addUserMessage(
      user.id,
      id,
      message,
      displayName(user)
    );
    if (data.missing) return { success: 0, status: 404, message: "Support request not found" };
    if (data.closed) return { success: 0, status: 409, message: "This request is closed. Create a new request for further help." };
    return { success: 1, message: "Reply sent", data };
  }

  async listAdminTickets(status = "all", search = "") {
    if (status !== "all" && !STATUSES.has(status)) {
      return { success: 0, status: 400, message: "Invalid support status" };
    }
    const query = typeof search === "string" ? search.trim().slice(0, 100) : "";
    return {
      success: 1,
      data: { tickets: await supportRepository.listAdminTickets({ status, search: query }) }
    };
  }

  async getAdminTicket(ticketId) {
    const id = positiveId(ticketId);
    if (!id) return { success: 0, status: 400, message: "Invalid support request ID" };
    const data = await supportRepository.getAdminTicket(id);
    if (!data) return { success: 0, status: 404, message: "Support request not found" };
    return { success: 1, data };
  }

  async replyAsAdmin(admin, ticketId, rawMessage) {
    const id = positiveId(ticketId);
    const message = normalizeText(rawMessage, 1000);
    if (!id) return { success: 0, status: 400, message: "Invalid support request ID" };
    if (!message) return { success: 0, status: 400, message: "Reply is required (up to 1,000 characters)" };

    const data = await supportRepository.addAdminMessage(
      id,
      message,
      admin.email || admin.phone || "Support team"
    );
    if (!data) return { success: 0, status: 404, message: "Support request not found" };
    if (data.closed) return { success: 0, status: 409, message: "This request is closed" };

    let pushSent = false;
    try {
      const delivery = await notificationService.sendPushNotification(
        data.ticket.user_id,
        "Support team replied",
        message.slice(0, 100)
      );
      pushSent = delivery?.push_sent === true;
    } catch (err) {
      console.error(`[support] Reply notification failed for ticket ${id}: ${err.message}`);
    }
    return {
      success: 1,
      message: "Reply saved",
      data: { ...data, push_sent: pushSent }
    };
  }

  async updateStatus(ticketId, status) {
    const id = positiveId(ticketId);
    if (!id) return { success: 0, status: 400, message: "Invalid support request ID" };
    if (!STATUSES.has(status)) return { success: 0, status: 400, message: "Invalid support status" };
    const ticket = await supportRepository.updateTicketStatus(id, status);
    if (!ticket) return { success: 0, status: 404, message: "Support request not found" };
    return { success: 1, message: "Support status updated", data: { ticket } };
  }
}

module.exports = new SupportService();
