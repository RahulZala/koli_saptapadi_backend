const express = require("express");
const supportController = require("../controllers/support.controller");
const { authenticateUser } = require("../middleware/auth");

const router = express.Router();

router.post("/support/tickets", authenticateUser, supportController.createTicket);
router.post("/support/tickets/list", authenticateUser, supportController.listUserTickets);
router.post("/support/tickets/detail", authenticateUser, supportController.getUserTicket);
router.post("/support/tickets/message", authenticateUser, supportController.addUserMessage);

module.exports = router;
