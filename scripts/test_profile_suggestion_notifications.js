const assert = require("node:assert/strict");
const notificationRepository = require("../src/repositories/notification.repository");
const profileSuggestionNotificationRepository = require("../src/repositories/profile-suggestion-notification.repository");
const notificationService = require("../src/services/notification.service");
const profileSuggestionNotificationService = require("../src/services/profile-suggestion-notification.service");

async function run() {
  const originals = {
    getUserFcmToken: notificationRepository.getUserFcmToken,
    claimDailyNotification: profileSuggestionNotificationRepository.claimDailyNotification,
    sendFCMPushNotification: notificationService.sendFCMPushNotification
  };
  const sent = [];
  let canSend = true;

  try {
    notificationRepository.getUserFcmToken = async () => '"quoted-test-token"';
    profileSuggestionNotificationRepository.claimDailyNotification = async () => canSend;
    notificationService.sendFCMPushNotification = async (...args) => sent.push(args);

    const profiles = [{ id: 17 }, { id: 18 }];
    const didSend = await profileSuggestionNotificationService.notifyForNewProfile(5, profiles);
    assert.equal(didSend, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], "quoted-test-token");
    assert.equal(sent[0][1], "A new profile for you");
    assert.equal(sent[0][4].type, "new_profile");
    assert.ok(
      profiles.some((profile) => profile.id === Number(sent[0][4].profile_id)),
      "Notification should target one of the returned suggested profiles"
    );

    canSend = false;
    assert.equal(await profileSuggestionNotificationService.notifyForNewProfile(5, profiles), false);
    assert.equal(sent.length, 1, "Daily limit should prevent repeated pushes");

    assert.equal(await profileSuggestionNotificationService.notifyForNewProfile(5, []), false);
    assert.equal(sent.length, 1, "Empty suggestion sets should not send a push");

    console.log("Profile suggestion notification tests passed");
  } finally {
    notificationRepository.getUserFcmToken = originals.getUserFcmToken;
    profileSuggestionNotificationRepository.claimDailyNotification = originals.claimDailyNotification;
    notificationService.sendFCMPushNotification = originals.sendFCMPushNotification;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
