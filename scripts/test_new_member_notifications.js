const assert = require("node:assert/strict");
const pool = require("../src/config/database");
const adminNotificationRepository = require("../src/repositories/admin-notification.repository");
const adminNotificationService = require("../src/services/admin-notification.service");
const notificationService = require("../src/services/notification.service");
const originalPoolQuery = pool.query;
pool.query = async () => [[], null];
const adminController = require("../src/controllers/admin.controller");
pool.query = originalPoolQuery;

async function run() {
  const originals = {
    getOppositeGenderRecipients: adminNotificationRepository.getOppositeGenderRecipients,
    createNewMemberNotifications: adminNotificationRepository.createNewMemberNotifications,
    sendFCMPushNotification: notificationService.sendFCMPushNotification
  };

  try {
    const recipients = [
      { id: 21, fcm_token: "fcm-one" },
      { id: 22, fcm_token: "fcm-fail" },
      { id: 23, fcm_token: null },
      { id: 24, fcm_token: '"fcm-one"' }
    ];
    let expectedGender = "male";
    let expectedFullName = "Asha Patel";
    let savedNotifications;
    const sentTokens = [];
    adminNotificationRepository.getOppositeGenderRecipients = async (gender, memberId) => {
      assert.equal(gender, expectedGender);
      assert.equal(memberId, 50);
      return recipients;
    };
    adminNotificationRepository.createNewMemberNotifications = async (...args) => {
      savedNotifications = args;
    };
    notificationService.sendFCMPushNotification = async (token, title, message, imageUrl, data) => {
      sentTokens.push(token);
      assert.equal(title, "New Verified Member");
      assert.equal(message, `${expectedFullName} has joined Koli Saptapadi. Check out the profile now.`);
      assert.equal(imageUrl, null);
      assert.deepEqual(data, { type: "new_member", user_id: 50, user_name: expectedFullName });
      if (token === "fcm-fail") throw new Error("test FCM failure");
    };

    const femaleMemberResult = await adminNotificationService.sendNewMemberNotification({
      id: 50,
      first_name: " Asha ",
      last_name: "Patel ",
      gender: "Female"
    });
    assert.deepEqual(savedNotifications, [
      [21, 22, 23, 24],
      50,
      "New Verified Member",
      "Asha Patel has joined Koli Saptapadi. Check out the profile now."
    ]);
    assert.deepEqual(sentTokens.sort(), ["fcm-fail", "fcm-one"]);
    assert.equal(femaleMemberResult.success, 1);
    assert.deepEqual(femaleMemberResult.data, {
      recipients: 4,
      push_sent: 1,
      push_failed: 1,
      without_device_token: 1
    });

    expectedGender = "female";
    expectedFullName = "Ravi Shah";
    const maleMemberResult = await adminNotificationService.sendNewMemberNotification({
      id: 50,
      first_name: "Ravi",
      last_name: "Shah",
      gender: "Male"
    });
    assert.equal(maleMemberResult.success, 1);
    assert.deepEqual(maleMemberResult.data, {
      recipients: 4,
      push_sent: 1,
      push_failed: 1,
      without_device_token: 1
    });
    assert.equal(sentTokens.length, 4);

    const unsupportedGender = await adminNotificationService.sendNewMemberNotification({
      id: 50,
      first_name: "Alex",
      last_name: "Patel",
      gender: "Other"
    });
    assert.equal(unsupportedGender.success, 0);

    const controllerOriginals = {
      execute: pool.execute,
      createAndSendNotification: notificationService.createAndSendNotification,
      sendNewMemberNotification: adminNotificationService.sendNewMemberNotification
    };
    try {
      let verified = false;
      let ownNotifications = 0;
      let newMemberBroadcasts = 0;
      pool.execute = async (query) => {
        if (query.includes("is_verified IS DISTINCT FROM TRUE")) {
          if (verified) return [[], null];
          verified = true;
          return [[{
            id: 50,
            first_name: "Asha",
            last_name: "Patel",
            gender: "Female",
            is_verified: true,
            document: true
          }], null];
        }
        assert.ok(query.includes("SET document = true"));
        return [[{ id: 50, is_verified: true, document: true }], null];
      };
      notificationService.createAndSendNotification = async () => {
        ownNotifications += 1;
      };
      adminNotificationService.sendNewMemberNotification = async () => {
        newMemberBroadcasts += 1;
        return { success: 1, data: { recipients: 4, push_sent: 2, push_failed: 0 } };
      };

      const makeResponse = () => {
        let body;
        return {
          json(value) {
            body = value;
            return this;
          },
          get body() {
            return body;
          }
        };
      };
      const request = { params: { id: "50" }, body: { action: "verify" } };
      const firstResponse = makeResponse();
      await adminController.updateUserKyc(request, firstResponse);
      assert.equal(firstResponse.body.new_member_notification.data.recipients, 4);
      assert.equal(newMemberBroadcasts, 1);
      assert.equal(ownNotifications, 1);

      const repeatedResponse = makeResponse();
      await adminController.updateUserKyc(request, repeatedResponse);
      assert.equal(repeatedResponse.body.message, "User is already verified.");
      assert.equal(newMemberBroadcasts, 1);
      assert.equal(ownNotifications, 1);
    } finally {
      pool.execute = controllerOriginals.execute;
      notificationService.createAndSendNotification = controllerOriginals.createAndSendNotification;
      adminNotificationService.sendNewMemberNotification = controllerOriginals.sendNewMemberNotification;
    }

    console.log("New-member audience, persistence, names, FCM delivery, and verification-trigger checks passed.");
  } finally {
    adminNotificationRepository.getOppositeGenderRecipients = originals.getOppositeGenderRecipients;
    adminNotificationRepository.createNewMemberNotifications = originals.createNewMemberNotifications;
    notificationService.sendFCMPushNotification = originals.sendFCMPushNotification;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
