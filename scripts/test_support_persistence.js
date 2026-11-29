const assert = require("node:assert/strict");
const pool = require("../src/config/database");
const supportRepository = require("../src/repositories/support.repository");
const notificationRepository = require("../src/repositories/notification.repository");
const profileService = require("../src/services/profile.service");
const userRepository = require("../src/repositories/user.repository");
const notificationService = require("../src/services/notification.service");
const env = require("../src/config/env");

async function testAdminReplyCommit() {
  const originalConnect = pool.connect;
  const originalEnsureTables = supportRepository.ensureTables;
  const originalCreateNotification = notificationRepository.createNotificationInTransaction;
  const calls = [];
  let ticketStatus = "open";
  let released = false;
  let insertedNotification;
  let notificationId = 99;

  supportRepository.ensureTables = async () => {};
  notificationRepository.createNotificationInTransaction = async (...args) => {
    calls.push("INSERT notification");
    insertedNotification = args.slice(1);
    return notificationId;
  };
  pool.connect = async () => ({
    async query(sql, params) {
      const statement = sql.trim();
      calls.push(statement);
      if (statement === "BEGIN" || statement === "COMMIT" || statement === "ROLLBACK") {
        return { rows: [] };
      }
      if (statement.startsWith("SELECT id, user_id, status FROM support_tickets")) {
        return { rows: [{ id: 21, user_id: 8, status: ticketStatus }] };
      }
      if (statement.startsWith("INSERT INTO support_messages")) {
        return {
          rows: [{
            id: 46,
            ticket_id: params[0],
            sender_type: "admin",
            sender_name: params[1],
            message: params[2]
          }]
        };
      }
      if (statement.startsWith("UPDATE support_tickets")) {
        return { rows: [{ id: 21, user_id: 8, status: "waiting_user" }] };
      }
      throw new Error(`Unexpected support persistence query: ${statement}`);
    },
    release() {
      released = true;
    }
  });

  try {
    const result = await supportRepository.addAdminMessage(21, "We can help", "Support");
    assert.equal(result.message.message, "We can help");
    assert.equal(result.ticket.user_id, 8);
    assert.ok(calls.indexOf("COMMIT") > calls.indexOf("INSERT notification"));
    assert.deepEqual(insertedNotification, [
      null,
      8,
      "Support team replied",
      "We can help",
      "support_reply",
      21
    ]);
    assert.equal(released, true);

    calls.length = 0;
    released = false;
    insertedNotification = undefined;
    ticketStatus = "closed";
    const closedResult = await supportRepository.addAdminMessage(21, "Follow up", "Support");
    assert.equal(closedResult.closed, true);
    assert.ok(calls.includes("ROLLBACK"));
    assert.equal(calls.some((sql) => sql.startsWith("INSERT INTO support_messages")), false);
    assert.equal(insertedNotification, undefined);
    assert.equal(released, true);

    calls.length = 0;
    released = false;
    ticketStatus = "open";
    notificationId = null;
    await assert.rejects(
      supportRepository.addAdminMessage(21, "Notification insert failed", "Support"),
      /Admin support reply was not persisted/
    );
    assert.ok(calls.includes("ROLLBACK"));
    assert.equal(calls.includes("COMMIT"), false);
    assert.equal(released, true);
  } finally {
    pool.connect = originalConnect;
    supportRepository.ensureTables = originalEnsureTables;
    notificationRepository.createNotificationInTransaction = originalCreateNotification;
  }
}

async function testFcmTokenRegistration() {
  const originalUpdateToken = userRepository.updateFCMToken;
  const updates = [];
  userRepository.updateFCMToken = async (...args) => updates.push(args);

  try {
    const invalid = await profileService.registerFcmToken(8, "  ");
    assert.equal(invalid.success, 0);
    assert.equal(updates.length, 0);

    const valid = await profileService.registerFcmToken(8, "  device-token  ");
    assert.equal(valid.success, 1);
    assert.deepEqual(updates, [[8, "device-token"]]);
  } finally {
    userRepository.updateFCMToken = originalUpdateToken;
  }
}

async function testAndroidNotificationChannel() {
  const originalFetch = global.fetch;
  const originalAccessToken = notificationService.getFirebaseAccessToken;
  let requestBody;
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return { ok: true };
  };
  notificationService.getFirebaseAccessToken = async () => "test-access-token";

  try {
    await notificationService.sendFCMPushNotification("device-token", "Support replied", "Open your ticket");
    assert.equal(
      requestBody.message.android.notification.channel_id,
      "com.kolisaptpadi"
    );
  } finally {
    global.fetch = originalFetch;
    notificationService.getFirebaseAccessToken = originalAccessToken;
  }
}

async function testRecipientSpecificPushToken() {
  const originals = {
    getUserFcmToken: notificationRepository.getUserFcmToken,
    sendFCMPushNotification: notificationService.sendFCMPushNotification,
    nodeEnv: env.NODE_ENV,
    testToken: env.FCM_TEST_DEVICE_TOKEN
  };
  let sentToken;
  notificationRepository.getUserFcmToken = async () => "actual-recipient-token";
  notificationService.sendFCMPushNotification = async (token) => {
    sentToken = token;
  };
  env.NODE_ENV = "development";
  env.FCM_TEST_DEVICE_TOKEN = "unrelated-test-device-token";

  try {
    const result = await notificationService.sendPushNotification(8, "Chat", "Hello");
    assert.equal(result.push_sent, true);
    assert.equal(sentToken, "actual-recipient-token");
  } finally {
    notificationRepository.getUserFcmToken = originals.getUserFcmToken;
    notificationService.sendFCMPushNotification = originals.sendFCMPushNotification;
    env.NODE_ENV = originals.nodeEnv;
    env.FCM_TEST_DEVICE_TOKEN = originals.testToken;
  }
}

async function main() {
  await testAdminReplyCommit();
  await testFcmTokenRegistration();
  await testAndroidNotificationChannel();
  await testRecipientSpecificPushToken();
  console.log("Support reply persistence and FCM token registration tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
