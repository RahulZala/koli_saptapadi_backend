const express = require("express");
const env = require("../config/env");
const birthdayController = require("../controllers/birthday.controller");
const { isValidCronAuthorization } = require("../utils/cron-auth");

const router = express.Router();

router.get("/birthday-notifications", (req, res, next) => {
  if (!env.CRON_SECRET) {
    return res.status(503).json({ success: false, error: "Cron endpoint is not configured" });
  }
  if (!isValidCronAuthorization(req.get("authorization"), env.CRON_SECRET)) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }
  return next();
}, birthdayController.runCron);

module.exports = router;
