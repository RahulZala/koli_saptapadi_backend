const notificationRepository = require("../repositories/notification.repository");
const profileSuggestionNotificationRepository = require("../repositories/profile-suggestion-notification.repository");
const notificationService = require("./notification.service");

class ProfileSuggestionNotificationService {
  async notifyForNewProfile(userId, profiles) {
    if (!Array.isArray(profiles) || profiles.length === 0) return false;

    const storedToken = await notificationRepository.getUserFcmToken(userId);
    const token = typeof storedToken === "string"
      ? storedToken.trim().replace(/^["']+|["']+$/g, "")
      : "";
    if (!token || ["null", "undefined"].includes(token.toLowerCase())) return false;

    const profile = profiles[Math.floor(Math.random() * profiles.length)];
    if (!profile || !Number.isInteger(Number(profile.id)) || Number(profile.id) <= 0) {
      return false;
    }

    const canSend = await profileSuggestionNotificationRepository.claimDailyNotification(userId);
    if (!canSend) return false;

    await notificationService.sendFCMPushNotification(
      token,
      "A new profile for you",
      "See a new profile that may match your preferences.",
      null,
      {
        type: "new_profile",
        profile_id: profile.id
      }
    );
    return true;
  }
}

module.exports = new ProfileSuggestionNotificationService();
