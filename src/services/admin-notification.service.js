const adminNotificationRepository = require("../repositories/admin-notification.repository");
const notificationService = require("./notification.service");

class AdminNotificationService {
  async sendNewMemberNotification(member) {
    const gender = String(member.gender || "").trim().toLowerCase();
    const recipientGender = gender === "female"
      ? "male"
      : gender === "male"
        ? "female"
        : null;
    if (!recipientGender) {
      return { success: 0, message: "New-member notifications require a Male or Female profile" };
    }

    const recipients = await adminNotificationRepository.getOppositeGenderRecipients(
      recipientGender,
      member.id
    );
    if (recipients.length === 0) {
      return {
        success: 1,
        data: { recipients: 0, push_sent: 0, push_failed: 0, without_device_token: 0 }
      };
    }

    const firstName = String(member.first_name || "").trim();
    const lastName = String(member.last_name || "").trim();
    const fullName = [firstName, lastName].filter(Boolean).join(" ") || "A new member";
    const title = "New Verified Member";
    const message = `${fullName} has joined Koli Saptapadi. Check out the profile now.`;
    const recipientIds = recipients.map((recipient) => recipient.id);
    await adminNotificationRepository.createNewMemberNotifications(
      recipientIds,
      member.id,
      title,
      message
    );

    const recipientTokens = recipients.map((recipient) =>
      String(recipient.fcm_token || "").trim().replace(/^["']+|["']+$/g, "")
    );
    const tokens = [...new Set(recipientTokens.filter((token) =>
      token && token.toLowerCase() !== "null" && token.toLowerCase() !== "undefined"
    ))];
    let pushSent = 0;
    let pushFailed = 0;

    for (let i = 0; i < tokens.length; i += 10) {
      const batch = tokens.slice(i, i + 10);
      const results = await Promise.all(batch.map(async (token) => {
        try {
          await notificationService.sendFCMPushNotification(
            token,
            title,
            message,
            null,
            { type: "new_member", user_id: member.id, user_name: fullName }
          );
          return true;
        } catch (error) {
          console.error(`[admin-notifications] New-member FCM delivery failed: ${error.message}`);
          return false;
        }
      }));
      pushSent += results.filter(Boolean).length;
      pushFailed += results.length - results.filter(Boolean).length;
    }

    return {
      success: 1,
      data: {
        recipients: recipients.length,
        push_sent: pushSent,
        push_failed: pushFailed,
        without_device_token: recipientTokens.filter((token) =>
          !token || token.toLowerCase() === "null" || token.toLowerCase() === "undefined"
        ).length
      }
    };
  }

  async send({ audience, userId, title, message, imageUrl }) {
    const recipients = await adminNotificationRepository.getActiveRecipients(audience, userId);
    if (audience === "user" && recipients.length === 0) {
      return { success: 0, status: 404, message: "Active user not found" };
    }
    if (recipients.length === 0) {
      return { success: 0, status: 404, message: "No active users found" };
    }

    const recipientIds = recipients.map((recipient) => recipient.id);
    await adminNotificationRepository.createAnnouncementNotifications(recipientIds, title, message, imageUrl);

    const tokens = [...new Set(recipients.map((recipient) => recipient.fcm_token).filter(Boolean))];
    let pushSent = 0;
    let pushFailed = 0;

    for (let i = 0; i < tokens.length; i += 10) {
      const batch = tokens.slice(i, i + 10);
      const results = await Promise.all(batch.map(async (token) => {
        try {
          await notificationService.sendFCMPushNotification(token, title, message, imageUrl);
          return true;
        } catch (err) {
          console.error(`[admin-notifications] FCM delivery failed: ${err.message}`);
          return false;
        }
      }));
      pushSent += results.filter(Boolean).length;
      pushFailed += results.length - results.filter(Boolean).length;
    }

    return {
      success: 1,
      data: {
        recipients: recipients.length,
        push_sent: pushSent,
        push_failed: pushFailed,
        without_device_token: recipients.filter((recipient) => !recipient.fcm_token).length
      }
    };
  }
}

module.exports = new AdminNotificationService();
