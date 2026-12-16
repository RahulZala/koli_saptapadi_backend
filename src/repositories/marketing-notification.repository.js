const pool = require("../config/database");

const PAID_STATUSES = "'paid', 'success', 'captured', 'completed'";
const PREMIUM_USER = `EXISTS (
  SELECT 1
  FROM subscription_payments p
  WHERE p.user_id = u.id AND p.status IN (${PAID_STATUSES})
)`;

class MarketingNotificationRepository {
  getAudienceCondition(audience) {
    switch (audience) {
      case "all":
      case "random":
        return "u.is_active = true";
      case "free":
        return `u.is_active = true AND NOT ${PREMIUM_USER}`;
      case "premium":
        return `u.is_active = true AND ${PREMIUM_USER}`;
      case "inactive":
        return "u.is_active = false";
      default:
        throw new Error("Unsupported marketing audience");
    }
  }

  async getAudienceStats(audience) {
    const [rows] = await pool.execute(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (
           WHERE LOWER(BTRIM(COALESCE(u.fcm_token, ''), ' "')) NOT IN ('', 'null', 'undefined')
         )::int AS with_fcm_token
       FROM users u
       WHERE ${this.getAudienceCondition(audience)}`
    );
    return {
      total: Number(rows[0]?.total || 0),
      withFcmToken: Number(rows[0]?.with_fcm_token || 0)
    };
  }

  async getAudienceSamples(audience, limit = 3) {
    const [rows] = await pool.execute(
      `SELECT u.id, u.first_name,
              CASE WHEN ${PREMIUM_USER} THEN 'Premium' ELSE 'Free' END AS user_segment
       FROM users u
       WHERE ${this.getAudienceCondition(audience)}
       ORDER BY ${audience === "random" ? "RANDOM()" : "u.id"}
       LIMIT $1`,
      [limit]
    );
    return rows;
  }

  async getRecipients(audience, sampleSize) {
    const isRandom = audience === "random";
    const [rows] = await pool.execute(
      `SELECT u.id, u.first_name, u.fcm_token,
              CASE WHEN ${PREMIUM_USER} THEN 'Premium' ELSE 'Free' END AS user_segment
       FROM users u
       WHERE ${this.getAudienceCondition(audience)}
       ORDER BY ${isRandom ? "RANDOM()" : "u.id"}
       ${isRandom ? "LIMIT $1" : ""}`,
      isRandom ? [sampleSize] : []
    );
    return rows;
  }
}

module.exports = new MarketingNotificationRepository();
