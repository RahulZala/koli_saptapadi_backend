const supportService = require("../services/support.service");

function sendResult(res, result) {
  if (!result.success) {
    return res.status(result.status || 400).json({ error: result.message });
  }
  return res.json(result.data);
}

class AdminSupportController {
  async listTickets(req, res) {
    try {
      return sendResult(res, await supportService.listAdminTickets(
        req.query.status || "all",
        req.query.search || ""
      ));
    } catch (err) {
      console.error("Admin support ticket list error:", err);
      return res.status(500).json({ error: "Failed to load support requests" });
    }
  }

  async getTicket(req, res) {
    try {
      return sendResult(res, await supportService.getAdminTicket(req.params.id));
    } catch (err) {
      console.error("Admin support ticket detail error:", err);
      return res.status(500).json({ error: "Failed to load support conversation" });
    }
  }

  async reply(req, res) {
    try {
      return sendResult(res, await supportService.replyAsAdmin(req.admin, req.params.id, req.body?.message));
    } catch (err) {
      console.error("Admin support reply error:", err);
      return res.status(500).json({ error: "Failed to send support reply" });
    }
  }

  async updateStatus(req, res) {
    try {
      return sendResult(res, await supportService.updateStatus(req.params.id, req.body?.status));
    } catch (err) {
      console.error("Admin support status update error:", err);
      return res.status(500).json({ error: "Failed to update support status" });
    }
  }
}

module.exports = new AdminSupportController();
