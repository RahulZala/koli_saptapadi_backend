const supportService = require("../services/support.service");

function sendResult(res, result) {
  if (!result.success) {
    return res.status(result.status || 400).json({ success: 0, message: result.message });
  }
  return res.json(result);
}

class SupportController {
  async createTicket(req, res, next) {
    try {
      return sendResult(res, await supportService.createTicket(req.user, req.body || {}));
    } catch (err) {
      next(err);
    }
  }

  async listUserTickets(req, res, next) {
    try {
      return sendResult(res, await supportService.listUserTickets(req.userId));
    } catch (err) {
      next(err);
    }
  }

  async getUserTicket(req, res, next) {
    try {
      return sendResult(res, await supportService.getUserTicket(req.userId, req.body?.ticket_id));
    } catch (err) {
      next(err);
    }
  }

  async addUserMessage(req, res, next) {
    try {
      return sendResult(
        res,
        await supportService.addUserMessage(req.user, req.body?.ticket_id, req.body?.message)
      );
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new SupportController();
