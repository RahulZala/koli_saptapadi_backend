const pool = require("../config/database");

class BirthdayNotificationRepository {
  async getGreetingForUser(userId, birthdayDate) {
    const [rows] = await pool.execute(
      `SELECT image_url
       FROM public.birthday_notifications
       WHERE user_id = $1
         AND birthday_date = $2
         AND image_url IS NOT NULL
       LIMIT 1`,
      [userId, birthdayDate]
    );
    return rows[0] || null;
  }

  async getBirthdayUsers(month, day, afterId, limit) {
    const [rows] = await pool.execute(
      `SELECT id, first_name, last_name, dob, fcm_token
       FROM public.users
       WHERE is_active = true
         AND dob IS NOT NULL
         AND EXTRACT(MONTH FROM dob)::int = $1
         AND EXTRACT(DAY FROM dob)::int = $2
         AND id > $3
       ORDER BY id
       LIMIT $4`,
      [month, day, afterId, limit]
    );
    return rows;
  }

  async getActiveUser(userId) {
    const [rows] = await pool.execute(
      `SELECT id, first_name, last_name, dob, fcm_token
       FROM public.users
       WHERE id = $1 AND is_active = true
       LIMIT 1`,
      [userId]
    );
    return rows[0] || null;
  }

  async markSkipped(userId, birthdayDate, reason) {
    await pool.execute(
      `INSERT INTO public.birthday_notifications AS current
         (user_id, birthday_date, notification_status, error_message)
       VALUES ($1, $2, 'skipped', $3)
       ON CONFLICT (user_id, birthday_date) DO UPDATE
       SET notification_status = 'skipped',
           error_message = EXCLUDED.error_message,
           updated_at = now()
       WHERE current.notification_status NOT IN ('sent', 'processing')`,
      [userId, birthdayDate, reason]
    );
  }

  async claimNotification(userId, birthdayDate, maxAttempts, staleMinutes) {
    await pool.execute(
      `INSERT INTO public.birthday_notifications (user_id, birthday_date)
       VALUES ($1, $2)
       ON CONFLICT (user_id, birthday_date) DO NOTHING`,
      [userId, birthdayDate]
    );
    const [rows] = await pool.execute(
      `UPDATE public.birthday_notifications
       SET notification_status = 'processing',
           attempts = attempts + 1,
           error_message = NULL,
           updated_at = now()
       WHERE user_id = $1
         AND birthday_date = $2
         AND attempts < $3
         AND (
           notification_status IN ('pending', 'failed', 'skipped')
           OR (notification_status = 'processing'
               AND updated_at < now() - make_interval(mins => $4::int))
         )
       RETURNING id, image_path, image_url, attempts`,
      [userId, birthdayDate, maxAttempts, staleMinutes]
    );
    return rows[0] || null;
  }

  async storeImage(userId, birthdayDate, claim, imagePath, imageUrl) {
    const [rows] = await pool.execute(
      `UPDATE public.birthday_notifications
       SET image_path = $5, image_url = $6, updated_at = now()
       WHERE user_id = $1
         AND birthday_date = $2
         AND id = $3
         AND attempts = $4
         AND notification_status = 'processing'
       RETURNING id`,
      [userId, birthdayDate, claim.id, claim.attempts, imagePath, imageUrl]
    );
    if (!rows.length) throw new Error("Birthday notification claim was lost before image storage");
  }

  async clearInvalidToken(userId, token) {
    await pool.execute(
      "UPDATE public.users SET fcm_token = NULL WHERE id = $1 AND fcm_token = $2",
      [userId, token]
    );
  }

  async markFailed(userId, birthdayDate, claim, error) {
    const reason = String(error?.message || error || "Unknown delivery error").slice(0, 1000);
    await pool.execute(
      `UPDATE public.birthday_notifications
       SET notification_status = 'failed',
           error_message = $5,
           updated_at = now()
       WHERE user_id = $1
         AND birthday_date = $2
         AND id = $3
         AND attempts = $4
         AND notification_status = 'processing'`,
      [userId, birthdayDate, claim.id, claim.attempts, reason]
    );
  }

  async recordAcceptedNotification(userId, birthdayDate, claim, title, message, imageUrl, messageName) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const inserted = await client.query(
        `INSERT INTO public.notifications (sender_id, receiver_id, title, message, type, reference_id, image_url)
         VALUES (NULL, $1, $2, $3, 'birthday', NULL, $4)
         RETURNING id`,
        [userId, title, message, imageUrl]
      );
      const notificationId = inserted.rows[0].id;
      const updated = await client.query(
        `UPDATE public.birthday_notifications
         SET notification_status = 'sent',
             notification_id = $5,
             fcm_message_name = $6,
             error_message = NULL,
             sent_at = now(),
             updated_at = now()
         WHERE user_id = $1
           AND birthday_date = $2
           AND id = $3
           AND attempts = $4
           AND notification_status = 'processing'
         RETURNING id`,
        [userId, birthdayDate, claim.id, claim.attempts, notificationId, messageName]
      );
      if (!updated.rows.length) {
        throw new Error("Birthday notification claim was lost before recording delivery");
      }
      await client.query("COMMIT");
      return notificationId;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = new BirthdayNotificationRepository();
