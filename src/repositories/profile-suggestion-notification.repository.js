const pool = require("../config/database");

class ProfileSuggestionNotificationRepository {
  async claimDailyNotification(userId) {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS profile_suggestion_notification_limits (
        user_id INTEGER PRIMARY KEY,
        sent_on DATE NOT NULL
      )
    `);

    const [rows] = await pool.execute(
      `INSERT INTO profile_suggestion_notification_limits (user_id, sent_on)
       VALUES ($1, CURRENT_DATE)
       ON CONFLICT (user_id) DO UPDATE
       SET sent_on = EXCLUDED.sent_on
       WHERE profile_suggestion_notification_limits.sent_on < CURRENT_DATE
       RETURNING user_id`,
      [userId]
    );
    return rows.length > 0;
  }
}

module.exports = new ProfileSuggestionNotificationRepository();
