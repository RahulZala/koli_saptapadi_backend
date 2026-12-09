const birthdayNotificationService = require("../services/birthday-notification.service");

const birthdayController = {
  async runCron(req, res) {
    try {
      const summary = await birthdayNotificationService.runDaily();
      const status = summary.notifications_failed > 0 ? 500 : 200;
      return res.status(status).json({
        success: summary.notifications_failed === 0,
        data: summary
      });
    } catch (error) {
      console.error(JSON.stringify({
        event: "birthday_notification_cron_failed",
        error: error.message
      }));
      return res.status(500).json({
        success: false,
        error: "Birthday notification run failed"
      });
    }
  },

  async testBirthdayNotification(req, res) {
    const userId = req.body?.user_id;
    if (!Number.isInteger(Number(userId)) || Number(userId) < 1) {
      return res.status(400).json({ success: false, error: "A positive user_id is required" });
    }
    if (req.body?.dry_run !== undefined && typeof req.body.dry_run !== "boolean") {
      return res.status(400).json({ success: false, error: "dry_run must be a boolean" });
    }

    try {
      const result = await birthdayNotificationService.testUser(Number(userId), req.body?.dry_run === true);
      if (result.status === "user_not_found") {
        return res.status(404).json({ success: false, error: "Active user not found" });
      }
      if (result.status === "not_birthday") {
        return res.status(409).json({ success: false, error: "Selected user does not have a birthday today; use dry_run to preview" });
      }
      if (result.status === "already_processed") {
        return res.status(409).json({ success: false, error: "Birthday notification was already processed for this user today" });
      }
      if (result.status === "skipped") {
        return res.status(409).json({ success: false, error: "Selected user has no registered FCM token" });
      }
      if (result.status === "failed") {
        return res.status(500).json({ success: false, error: "Birthday notification could not be sent" });
      }
      return res.json({ success: true, data: result.data });
    } catch (error) {
      console.error(JSON.stringify({
        event: "birthday_notification_test_failed",
        user_id: Number(userId),
        error: error.message
      }));
      return res.status(500).json({ success: false, error: "Birthday notification test failed" });
    }
  }
};

module.exports = birthdayController;
