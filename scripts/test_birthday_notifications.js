const assert = require("node:assert/strict");
const sharp = require("sharp");
const {
  getDateInTimeZone,
  isValidDateOnly,
  isBirthdayOnDate,
  normalizeFcmToken
} = require("../src/utils/birthday");
const { isValidCronAuthorization } = require("../src/utils/cron-auth");
const { generateBirthdayImage } = require("../src/services/birthday-image.service");
const notificationService = require("../src/services/notification.service");
const birthdayNotificationService = require("../src/services/birthday-notification.service");
const birthdayRepository = require("../src/repositories/birthday-notification.repository");
const profileRepository = require("../src/repositories/profile.repository");
const profileService = require("../src/services/profile.service");
const birthdayImageService = require("../src/services/birthday-image.service");
const cloudflareService = require("../src/services/cloudflare.service");
const cloudflareConfig = require("../src/config/cloudflare");

async function run() {
  assert.equal(getDateInTimeZone(new Date("2026-12-06T18:30:00.000Z")), "2026-12-07");
  assert.equal(getDateInTimeZone(new Date("2026-12-07T02:30:00.000Z")), "2026-12-07");
  assert.equal(isValidDateOnly("2026-02-29"), false);
  assert.equal(isValidDateOnly("2024-02-29"), true);
  assert.equal(isBirthdayOnDate("2000-02-29", "2024-02-29"), true);
  assert.equal(isBirthdayOnDate("2000-02-29", "2025-02-28"), false);
  const postgresDate = require("pg").types.getTypeParser(1082)("2000-12-09");
  assert.equal(isBirthdayOnDate(postgresDate, "2026-12-09"), true);
  assert.equal(isBirthdayOnDate(new Date(Number.NaN), "2026-12-09"), false);
  assert.equal(isBirthdayOnDate("invalid", "2026-12-07"), false);
  assert.equal(normalizeFcmToken('"device-token"'), "device-token");
  assert.equal(normalizeFcmToken('""'), "");

  assert.equal(isValidCronAuthorization("Bearer cron-secret", "cron-secret"), true);
  assert.equal(isValidCronAuthorization("Bearer wrong-secret", "cron-secret"), false);
  assert.equal(isValidCronAuthorization("cron-secret", "cron-secret"), false);
  assert.equal(isValidCronAuthorization("Bearer cron-secret", ""), false);

  const image = await generateBirthdayImage('A & <B> "C"', 42);
  const metadata = await sharp(image).metadata();
  assert.equal(metadata.format, "png");
  assert.equal(metadata.width, 1024);
  assert.equal(metadata.height, 1536);

  const originalFetch = global.fetch;
  const originalGetAccessToken = notificationService.getFirebaseAccessToken;
  try {
    let sentPayload;
    notificationService.getFirebaseAccessToken = async () => "test-access-token";
    global.fetch = async (_url, options) => {
      sentPayload = JSON.parse(options.body);
      return { ok: true, json: async () => ({ name: "projects/test/messages/1" }) };
    };
    const accepted = await notificationService.sendFCMPushNotification(
      "device-token",
      "Happy Birthday",
      "Your greeting is ready",
      "https://images.example.test/birthday.png",
      { type: "birthday", user_id: 42, image_url: "https://images.example.test/birthday.png" }
    );
    assert.equal(accepted.name, "projects/test/messages/1");
    assert.equal(sentPayload.message.data.type, "birthday");
    assert.equal(sentPayload.message.data.user_id, "42");
    assert.equal(sentPayload.message.android.notification.click_action, "com.kolisaptapadi.OPEN_BIRTHDAY_GREETING");
  } finally {
    global.fetch = originalFetch;
    notificationService.getFirebaseAccessToken = originalGetAccessToken;
  }

  const originals = {
    claimNotification: birthdayRepository.claimNotification,
    storeImage: birthdayRepository.storeImage,
    recordAcceptedNotification: birthdayRepository.recordAcceptedNotification,
    markFailed: birthdayRepository.markFailed,
    markSkipped: birthdayRepository.markSkipped,
    generateBirthdayImage: birthdayImageService.generateBirthdayImage,
    uploadBuffer: cloudflareService.uploadBuffer,
    sendFCMPushNotification: notificationService.sendFCMPushNotification,
    isLive: cloudflareConfig.isLive,
    publicUrl: cloudflareConfig.publicUrl
  };
  try {
    let generated = 0;
    let uploaded = 0;
    let sends = 0;
    let recorded = false;
    const claim = { id: 8, attempts: 1, image_path: null, image_url: null };
    birthdayRepository.claimNotification = async () => claim;
    birthdayRepository.storeImage = async (_userId, _date, _claim, imagePath, imageUrl) => {
      assert.equal(imagePath, "birthday-greetings/2026/12/42.png");
      assert.equal(imageUrl, "https://images.example.test/birthday.png");
    };
    birthdayRepository.recordAcceptedNotification = async (...args) => {
      assert.equal(args[2], claim);
      assert.equal(args[5], "https://images.example.test/birthday.png");
      recorded = true;
    };
    birthdayRepository.markFailed = async () => assert.fail("successful push must not be marked failed");
    birthdayImageService.generateBirthdayImage = async (name, userId) => {
      generated += 1;
      assert.equal(name, "Asha");
      assert.equal(userId, 42);
      return Buffer.from("png");
    };
    cloudflareService.uploadBuffer = async (buffer, key, contentType) => {
      uploaded += 1;
      assert.equal(buffer.toString(), "png");
      assert.equal(key, "birthday-greetings/2026/12/42.png");
      assert.equal(contentType, "image/png");
      return "https://images.example.test/birthday.png";
    };
    cloudflareConfig.isLive = true;
    cloudflareConfig.publicUrl = "https://images.example.test";
    notificationService.sendFCMPushNotification = async (token, title, _body, imageUrl, data) => {
      sends += 1;
      assert.equal(token, "device-token");
      assert.equal(title, "🎂 Happy Birthday, Asha!");
      assert.equal(imageUrl, "https://images.example.test/birthday.png");
      assert.equal(data.type, "birthday");
      if (sends === 1) throw Object.assign(new Error("temporary FCM failure"), { statusCode: 503 });
      return { name: "projects/test/messages/2" };
    };

    const delivery = await birthdayNotificationService.processUser(
      { id: 42, first_name: "Asha", fcm_token: '"device-token"' },
      "2026-12-07"
    );
    assert.equal(delivery.outcome, "sent");
    assert.equal(delivery.imageGenerated, true);
    assert.equal(delivery.imageUploaded, true);
    assert.equal(generated, 1);
    assert.equal(uploaded, 1);
    assert.equal(sends, 2);
    assert.equal(recorded, true);

    birthdayRepository.claimNotification = async () => null;
    const duplicate = await birthdayNotificationService.processUser(
      { id: 42, first_name: "Asha", fcm_token: "device-token" },
      "2026-12-07"
    );
    assert.equal(duplicate.outcome, "already_processed");
    assert.equal(sends, 2);

    let skipped = false;
    birthdayRepository.markSkipped = async (_userId, _date, reason) => {
      assert.equal(reason, "No registered FCM token");
      skipped = true;
    };
    const noToken = await birthdayNotificationService.processUser(
      { id: 43, first_name: "Friend", fcm_token: '""' },
      "2026-12-07"
    );
    assert.equal(noToken.outcome, "skipped");
    assert.equal(skipped, true);
  } finally {
    Object.assign(birthdayRepository, {
      claimNotification: originals.claimNotification,
      storeImage: originals.storeImage,
      recordAcceptedNotification: originals.recordAcceptedNotification,
      markFailed: originals.markFailed,
      markSkipped: originals.markSkipped
    });
    birthdayImageService.generateBirthdayImage = originals.generateBirthdayImage;
    cloudflareService.uploadBuffer = originals.uploadBuffer;
    notificationService.sendFCMPushNotification = originals.sendFCMPushNotification;
    cloudflareConfig.isLive = originals.isLive;
    cloudflareConfig.publicUrl = originals.publicUrl;
  }

  const profileOriginals = {
    getCompleteProfile: profileRepository.getCompleteProfile,
    getGreetingForUser: birthdayRepository.getGreetingForUser
  };
  try {
    const storedGreeting = { image_url: "https://images.example.test/asha.png" };
    profileRepository.getCompleteProfile = async (userId) => {
      assert.equal(userId, 103);
      return { user: { id: userId }, plan: null, permissions: { can_view_profiles: false } };
    };
    birthdayRepository.getGreetingForUser = async (userId, birthdayDate) => {
      assert.equal(userId, 103);
      assert.match(birthdayDate, /^\d{4}-\d{2}-\d{2}$/);
      return storedGreeting;
    };
    const existingProfileResponse = await profileService.getCompleteProfile(103);
    assert.equal(existingProfileResponse.success, 1);
    assert.deepEqual(existingProfileResponse.data.birthday_greeting, storedGreeting);
  } finally {
    profileRepository.getCompleteProfile = profileOriginals.getCompleteProfile;
    birthdayRepository.getGreetingForUser = profileOriginals.getGreetingForUser;
  }

  console.log("Birthday date, auth, token, PNG generation, and FCM payload checks passed.");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
