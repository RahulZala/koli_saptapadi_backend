const pool = require("../config/database");

class AdminNotificationRepository {
  async getActiveRecipients(audience, userId) {
    const where = audience === "all" ? "is_active = true" : "is_active = true AND id = $1";
    const params = audience === "all" ? [] : [userId];
    const [rows] = await pool.execute(
      `SELECT id, fcm_token FROM users WHERE ${where} ORDER BY id`,
      params
    );
    return rows;
  }

  async getOppositeGenderRecipients(gender, memberId) {
    const [rows] = await pool.execute(
      `SELECT id, fcm_token
       FROM users
       WHERE is_active = true
         AND LOWER(BTRIM(gender)) = $1
         AND id <> $2
       ORDER BY id`,
      [gender, memberId]
    );
    return rows;
  }

  async createAnnouncementNotifications(userIds, title, message, imageUrl) {
    if (!userIds.length) return;
    await pool.execute(
      `INSERT INTO notifications (sender_id, receiver_id, title, message, type, reference_id, image_url)
       SELECT NULL, u.id, $2, $3, 'admin_announcement', NULL, $4
       FROM users u
       WHERE u.id = ANY($1::int[]) AND u.is_active = true`,
      [userIds, title, message, imageUrl || null]
    );
  }

  async createNewMemberNotifications(userIds, memberId, title, message) {
    if (!userIds.length) return;
    await pool.execute(
      `INSERT INTO notifications (sender_id, receiver_id, title, message, type, reference_id)
       SELECT NULL, u.id, $3, $4, 'new_member', $2
       FROM users u
       WHERE u.id = ANY($1::int[]) AND u.is_active = true`,
      [userIds, memberId, title, message]
    );
  }
}

module.exports = new AdminNotificationRepository();
