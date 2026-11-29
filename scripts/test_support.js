const assert = require("node:assert/strict");
const supportRepository = require("../src/repositories/support.repository");
const notificationService = require("../src/services/notification.service");
const supportService = require("../src/services/support.service");

async function main() {
  let created;
  let userReply;
  let adminReply;
  let detailArgs;
  let sentNotification;
  supportRepository.createTicket = async (...args) => {
    created = args;
    return { ticket: { id: 21 }, message: { id: 44 } };
  };
  supportRepository.addUserMessage = async (...args) => {
    userReply = args;
    return { ticket: { id: args[1] }, message: { id: 45 } };
  };
  supportRepository.addAdminMessage = async (...args) => {
    adminReply = args;
    return { ticket: { id: args[0], user_id: 8 }, message: { id: 46 } };
  };
  supportRepository.getUserTicket = async (...args) => {
    detailArgs = args;
    return { ticket: { id: args[1] }, messages: [] };
  };
  supportRepository.updateTicketStatus = async (id, status) => ({ id, status });
  notificationService.sendPushNotification = async (...args) => {
    sentNotification = args;
    return { push_sent: true };
  };

  const user = { id: 8, first_name: "Test", last_name: "Member" };
  const invalidCategory = await supportService.createTicket(user, {
    subject: "Help",
    category: "unknown",
    message: "Question"
  });
  assert.equal(invalidCategory.success, 0);
  assert.equal(created, undefined);

  const ticket = await supportService.createTicket(user, {
    subject: "Profile help",
    category: "profile",
    message: "Please help"
  });
  assert.equal(ticket.success, 1);
  assert.deepEqual(created, [8, "Profile help", "profile", "Please help", "Test Member"]);
  assert.equal((await supportService.getUserTicket(8, 21)).success, 1);
  assert.deepEqual(detailArgs, [8, 21]);
  assert.equal((await supportService.getUserTicket(8, "bad")).success, 0);

  const reply = await supportService.addUserMessage(user, 21, "More details");
  assert.equal(reply.success, 1);
  assert.equal(userReply[0], 8);
  assert.equal(userReply[1], 21);
  assert.equal((await supportService.addUserMessage(user, 21, " ")).success, 0);
  supportRepository.addUserMessage = async () => ({ closed: true });
  assert.equal((await supportService.addUserMessage(user, 21, "Follow up")).status, 409);

  const adminResult = await supportService.replyAsAdmin({ email: "admin@example.test" }, 21, "We can help");
  assert.equal(adminResult.success, 1);
  assert.equal(adminResult.data.push_sent, true);
  assert.deepEqual(adminReply, [21, "We can help", "admin@example.test"]);
  assert.deepEqual(sentNotification, [8, "Support team replied", "We can help"]);

  assert.equal((await supportService.updateStatus(21, "invalid")).success, 0);
  assert.equal((await supportService.updateStatus(21, "resolved")).data.ticket.status, "resolved");
  console.log("Support ticket validation, user/admin replies, notification, and status checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
