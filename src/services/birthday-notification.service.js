const cloudflareConfig = require("../config/cloudflare");
const birthdayImageService = require("./birthday-image.service");
const cloudflareService = require("./cloudflare.service");
const notificationService = require("./notification.service");
const birthdayRepository = require("../repositories/birthday-notification.repository");
const {
  getDateInTimeZone,
  isValidDateOnly,
  isBirthdayOnDate,
  normalizeFcmToken
} = require("../utils/birthday");

const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_CONCURRENCY = 5;
const MAX_ATTEMPTS = 3;
const STALE_PROCESSING_MINUTES = 20;
const NOTIFICATION_BODY = "Wishing you a wonderful birthday filled with happiness, love and success. Your special birthday greeting is ready!";

function getUserName(user) {
  return String(user.first_name || "").trim() || "Friend";
}

function retryableFcmError(error) {
  return !error.statusCode || error.statusCode === 429 || error.statusCode >= 500;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

class BirthdayNotificationService {
  async runDaily(birthdayDate = getDateInTimeZone()) {
    if (!isValidDateOnly(birthdayDate)) {
      throw new Error("Birthday notification date must be a valid YYYY-MM-DD date");
    }
    const dateParts = birthdayDate.split("-").map(Number);
    const [, month, day] = dateParts;
    const startedAt = Date.now();
    const summary = {
      execution_date: birthdayDate,
      time_zone: "Asia/Kolkata",
      total_birthday_users: 0,
      eligible_users: 0,
      images_generated: 0,
      images_uploaded: 0,
      notifications_sent: 0,
      notifications_failed: 0,
      notifications_skipped: 0,
      duration_ms: 0
    };
    let afterId = 0;
    const configuredPageSize = Number.parseInt(process.env.BIRTHDAY_BATCH_SIZE || "", 10) || DEFAULT_PAGE_SIZE;
    const configuredConcurrency = Number.parseInt(process.env.BIRTHDAY_CONCURRENCY || "", 10) || DEFAULT_CONCURRENCY;
    const pageSize = Math.min(200, Math.max(1, configuredPageSize));
    const concurrency = Math.min(10, Math.max(1, configuredConcurrency));

    while (true) {
      const users = await birthdayRepository.getBirthdayUsers(month, day, afterId, pageSize);
      if (!users.length) break;
      summary.total_birthday_users += users.length;

      for (let index = 0; index < users.length; index += concurrency) {
        const batch = users.slice(index, index + concurrency);
        summary.eligible_users += batch.filter((user) => normalizeFcmToken(user.fcm_token)).length;
        const results = await Promise.all(batch.map((user) => this.processUser(user, birthdayDate)));
        for (const result of results) {
          summary.images_generated += Number(result.imageGenerated);
          summary.images_uploaded += Number(result.imageUploaded);
          if (result.outcome === "sent") summary.notifications_sent += 1;
          else if (result.outcome === "failed") summary.notifications_failed += 1;
          else summary.notifications_skipped += 1;
        }
      }

      afterId = users[users.length - 1].id;
      if (users.length < pageSize) break;
    }

    summary.duration_ms = Date.now() - startedAt;
    console.info(JSON.stringify({ event: "birthday_notification_run_completed", ...summary }));
    return summary;
  }

  async processUser(user, birthdayDate) {
    const token = normalizeFcmToken(user.fcm_token);
    if (!token) {
      await birthdayRepository.markSkipped(user.id, birthdayDate, "No registered FCM token");
      return { outcome: "skipped", imageGenerated: false, imageUploaded: false };
    }

    const claim = await birthdayRepository.claimNotification(
      user.id,
      birthdayDate,
      MAX_ATTEMPTS,
      STALE_PROCESSING_MINUTES
    );
    if (!claim) {
      return { outcome: "already_processed", imageGenerated: false, imageUploaded: false };
    }

    const userName = getUserName(user);
    const title = `🎂 Happy Birthday, ${userName}!`;
    const imagePath = claim.image_path || `birthday-greetings/${birthdayDate.slice(0, 4)}/${birthdayDate.slice(5, 7)}/${user.id}.png`;
    let imageUrl = claim.image_url;
    let imageGenerated = false;
    let imageUploaded = false;

    try {
      if (!imageUrl) {
        this.assertStorageAvailable();
        const imageBuffer = await birthdayImageService.generateBirthdayImage(userName, user.id);
        imageGenerated = true;
        imageUrl = await cloudflareService.uploadBuffer(imageBuffer, imagePath, "image/png");
        imageUploaded = true;
        if (!/^https:\/\//i.test(imageUrl)) {
          throw new Error("Birthday image storage did not return a public HTTPS URL");
        }
        await birthdayRepository.storeImage(user.id, birthdayDate, claim, imagePath, imageUrl);
      }

      let fcmResult;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          fcmResult = await notificationService.sendFCMPushNotification(
            token,
            title,
            NOTIFICATION_BODY,
            imageUrl,
            {
              type: "birthday",
              user_id: user.id,
              user_name: userName,
              image_url: imageUrl,
              birthday_date: birthdayDate,
              deep_link: `kolisaptapadi://birthday?image_url=${encodeURIComponent(imageUrl)}`
            }
          );
          break;
        } catch (error) {
          if (error.firebaseErrorCode === "UNREGISTERED") {
            await birthdayRepository.clearInvalidToken(user.id, user.fcm_token);
            throw error;
          }
          if (attempt === 1 || !retryableFcmError(error)) throw error;
          await delay(250 * (attempt + 1));
        }
      }

      await birthdayRepository.recordAcceptedNotification(
        user.id,
        birthdayDate,
        claim,
        title,
        NOTIFICATION_BODY,
        imageUrl,
        fcmResult?.name || null
      );
      return { outcome: "sent", imageGenerated, imageUploaded };
    } catch (error) {
      try {
        await birthdayRepository.markFailed(user.id, birthdayDate, claim, error);
      } catch (stateError) {
        console.error(JSON.stringify({
          event: "birthday_notification_status_update_failed",
          user_id: user.id,
          birthday_date: birthdayDate,
          error: stateError.message
        }));
      }
      console.error(JSON.stringify({
        event: "birthday_notification_delivery_failed",
        user_id: user.id,
        birthday_date: birthdayDate,
        error: error.message,
        firebase_error_code: error.firebaseErrorCode || null
      }));
      return { outcome: "failed", imageGenerated, imageUploaded };
    }
  }

  async testUser(userId, dryRun = false) {
    const user = await birthdayRepository.getActiveUser(userId);
    if (!user) return { status: "user_not_found" };

    const userName = getUserName(user);
    const birthdayDate = getDateInTimeZone();
    if (dryRun) {
      const image = await birthdayImageService.generateBirthdayImage(userName, user.id);
      return {
        status: "dry_run",
        data: {
          user_id: user.id,
          user_name: userName,
          birthday_date: birthdayDate,
          birthday_today: isBirthdayOnDate(user.dob, birthdayDate),
          image_content_type: "image/png",
          image_size_bytes: image.length,
          image_base64: image.toString("base64")
        }
      };
    }

    if (!isBirthdayOnDate(user.dob, birthdayDate)) return { status: "not_birthday" };
    const result = await this.processUser(user, birthdayDate);
    return { status: result.outcome, data: result };
  }

  assertStorageAvailable() {
    if (!cloudflareConfig.isLive || !cloudflareConfig.publicUrl) {
      throw new Error("Birthday image storage is unavailable; configure live Cloudflare R2 credentials and public URL");
    }
    let publicUrl;
    try {
      publicUrl = new URL(cloudflareConfig.publicUrl);
    } catch {
      throw new Error("CLOUDFLARE_R2_PUBLIC_URL must be a valid HTTPS URL");
    }
    if (publicUrl.protocol !== "https:") {
      throw new Error("CLOUDFLARE_R2_PUBLIC_URL must use HTTPS");
    }
  }
}

module.exports = new BirthdayNotificationService();
