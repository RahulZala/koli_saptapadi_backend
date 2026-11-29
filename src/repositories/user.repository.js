const pool = require("../config/database");

class UserRepository {
  async findByEmail(email) {
    const [rows] = await pool.execute(
      "SELECT id, first_name, last_name, email, password, is_active FROM users WHERE email = $1",
      [email]
    );
    return rows[0] || null;
  }

  async findByPhone(phone) {
    if (!phone) return null;
    const raw = String(phone).trim().replace(/^\+91/, "").replace(/\D/g, "");
    const withPlus91 = `+91${raw}`;
    const with91 = `91${raw}`;
    const [rows] = await pool.execute(
      "SELECT id, is_active, phone FROM users WHERE phone = $1 OR phone = $2 OR phone = $3 OR phone = $4 LIMIT 1",
      [phone, raw, withPlus91, with91]
    );
    return rows[0] || null;
  }

  async findById(id) {
    const [rows] = await pool.execute(
      "SELECT id, first_name, last_name, phone, is_verified, is_active, fcm_token, api_token FROM users WHERE id = $1",
      [id]
    );
    return rows[0] || null;
  }

  async createOTP(phone, otp, expiryMinutes) {
    const [rows] = await pool.execute(
      "INSERT INTO user_otps (phone, otp, expires_at) VALUES ($1, $2, CURRENT_TIMESTAMP + make_interval(mins => $3::int)) RETURNING id",
      [phone, otp, expiryMinutes]
    );
    return rows[0] ? rows[0].id : null;
  }

  async findLatestOTP(phone, otp) {
    if (!phone || !otp) return null;
    const raw = String(phone).trim().replace(/^\+91/, "").replace(/\D/g, "");
    const withPlus91 = `+91${raw}`;
    const with91 = `91${raw}`;
    const [rows] = await pool.execute(
      "SELECT id, expires_at, expires_at > CURRENT_TIMESTAMP AS is_valid FROM user_otps WHERE (phone = $1 OR phone = $2 OR phone = $3 OR phone = $4) AND otp = $5 AND is_used = false ORDER BY id DESC LIMIT 1",
      [phone, raw, withPlus91, with91, String(otp)]
    );
    return rows[0] || null;
  }

  async markOTPUsed(otpId) {
    await pool.execute(
      "UPDATE user_otps SET is_used = true WHERE id = $1",
      [otpId]
    );
  }

  async createUserFromPhone(phone) {
    const [rows] = await pool.execute(
      "INSERT INTO users (phone, is_verified) VALUES ($1, false) RETURNING id",
      [phone]
    );
    return rows[0] ? rows[0].id : null;
  }

  async updateTokenAndVerify(userId, token) {
    await pool.execute(
      "UPDATE users SET api_token = $1 WHERE id = $2",
      [token, userId]
    );
  }

  async updateFCMToken(userId, fcmToken) {
    await pool.execute(
      "UPDATE users SET fcm_token = $1 WHERE id = $2",
      [fcmToken, userId]
    );
  }

  async clearTokens(userId) {
    await pool.execute(
      "UPDATE users SET fcm_token = NULL, api_token = NULL WHERE id = $1",
      [userId]
    );
  }

  async deactivateUser(userId) {
    await pool.execute(
      "UPDATE users SET is_active = false, fcm_token = NULL, api_token = NULL WHERE id = $1",
      [userId]
    );
  }

  async getReportsCount(fromUserId, toUserId) {
    const [rows] = await pool.execute(
      "SELECT COUNT(*)::int as total FROM user_reports WHERE from_user_id = $1 AND to_user_id = $2",
      [fromUserId, toUserId]
    );
    return rows[0] ? parseInt(rows[0].total, 10) : 0;
  }

  async createReport(fromUserId, toUserId, reason) {
    await pool.execute(
      "INSERT INTO user_reports (from_user_id, to_user_id, reason) VALUES ($1, $2, $3)",
      [fromUserId, toUserId, reason]
    );
  }

  async getTotalReportsAgainstUser(toUserId) {
    const [rows] = await pool.execute(
      "SELECT COUNT(*)::int as total FROM user_reports WHERE to_user_id = $1",
      [toUserId]
    );
    return rows[0] ? parseInt(rows[0].total, 10) : 0;
  }

  async ensureReportTable() {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS user_reports (
          id SERIAL PRIMARY KEY,
          from_user_id INT NOT NULL,
          to_user_id INT NOT NULL,
          reason TEXT NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_user_reports_pair ON user_reports(from_user_id, to_user_id);
      `);
    } catch (err) {
      console.warn("Notice ensuring user_reports table:", err.message);
    }
  }

  async isReportedBetween(user1, user2) {
    await this.ensureReportTable();
    const [rows] = await pool.execute(
      `SELECT id FROM user_reports
       WHERE (from_user_id = $1 AND to_user_id = $2)
          OR (from_user_id = $2 AND to_user_id = $1)
       LIMIT 1`,
      [user1, user2]
    );
    return rows.length > 0;
  }
}

module.exports = new UserRepository();
