const crypto = require("crypto");
const env = require("../config/env");
const notificationRepository = require("../repositories/notification.repository");

let cachedAccessToken = null;
let accessTokenExpiresAt = 0;

class NotificationService {
  async createAndSendNotification(senderId, receiverId, title, message, type, referenceId) {
    // const notificationId = await notificationRepository.createNotification(
    //   senderId,
    //   receiverId,
    //   title,
    //   message,
    //   type,
    //   referenceId
    // );

    const pushResult = await this.sendPushNotification(receiverId, title, message);
    return { ...pushResult };
  }

  async sendPushNotification(receiverId, title, message, imageUrl) {
    const storedToken = await notificationRepository.getUserFcmToken(receiverId);
    const fcmToken = typeof storedToken === "string"
      ? storedToken.trim().replace(/^["']+|["']+$/g, "")
      : "";
    if (!fcmToken) {
      console.warn(`[notifications] No FCM token registered for recipient ${receiverId}`);
      return { push_sent: false, reason: "missing_token" };
    }

    try {
      await this.sendFCMPushNotification(fcmToken, title, message, imageUrl);
      return { push_sent: true };
    } catch (err) {
      console.error(`[notifications] FCM delivery failed for recipient ${receiverId}: ${err.message}`);
      return { push_sent: false, reason: "delivery_failed" };
    }
  }

  async sendFCMPushNotification(token, title, body, imageUrl, data = {}) {
    const accessToken = await this.getFirebaseAccessToken();
    const stringData = Object.fromEntries(
      Object.entries(data)
        .filter(([, value]) => value !== undefined && value !== null)
        .map(([key, value]) => [key, String(value)])
    );
    const response = await fetch(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/messages:send`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          message: {
            token,
            notification: {
              title,
              body,
              ...(imageUrl ? { image: imageUrl } : {})
            },
            ...(Object.keys(stringData).length ? { data: stringData } : {}),
            android: {
              notification: {
                channel_id: "com.kolisaptpadi",
                ...(stringData.type === "birthday"
                  ? { click_action: "com.kolisaptapadi.OPEN_BIRTHDAY_GREETING" }
                  : {})
              }
            }
          }
        })
      }
    );

    if (!response.ok) {
      const details = await response.text();
      let firebaseErrorCode = "";
      try {
        const payload = JSON.parse(details);
        firebaseErrorCode = payload.error?.details?.find((item) => item.errorCode)?.errorCode || "";
      } catch {
        firebaseErrorCode = "";
      }
      const error = new Error(`Firebase Cloud Messaging returned ${response.status}: ${details}`);
      error.statusCode = response.status;
      error.firebaseErrorCode = firebaseErrorCode;
      throw error;
    }

    return response.json();
  }

  async getFirebaseAccessToken() {
    if (cachedAccessToken && accessTokenExpiresAt > Date.now()) {
      return cachedAccessToken;
    }

    if (!env.FIREBASE_PROJECT_ID || !env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) {
      throw new Error("Firebase service-account credentials are not configured");
    }

    const now = Math.floor(Date.now() / 1000);
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsignedAssertion = [
      encode({ alg: "RS256", typ: "JWT" }),
      encode({
        iss: env.FIREBASE_CLIENT_EMAIL,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600
      })
    ].join(".");
    const signature = crypto
      .createSign("RSA-SHA256")
      .update(unsignedAssertion)
      .end()
      .sign(env.FIREBASE_PRIVATE_KEY)
      .toString("base64url");
    const assertion = `${unsignedAssertion}.${signature}`;
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion
      })
    });

    const result = await response.json();
    if (!response.ok || !result.access_token) {
      throw new Error(`Firebase authorization failed (${response.status}): ${result.error_description || result.error || "No access token returned"}`);
    }

    cachedAccessToken = result.access_token;
    accessTokenExpiresAt = Date.now() + Math.max((result.expires_in - 60) * 1000, 0);
    return cachedAccessToken;
  }

  async getNotifications(userId, page = 1, limit = 10) {
    await notificationRepository.markAllAsRead(userId);
    const data = await notificationRepository.getNotificationList(userId, parseInt(page, 10), parseInt(limit, 10));
    return {
      success: 1,
      data
    };
  }

  async getUnreadCount(userId) {
    return {
      success: 1,
      data: { unread_count: await notificationRepository.getUnreadCount(userId) }
    };
  }
}

module.exports = new NotificationService();
