const marketingNotificationRepository = require("../repositories/marketing-notification.repository");
const marketingFcmService = require("./marketing-fcm.service");

class MarketingNotificationService {
  generateCopy(audience, campaignType, promotion) {
    const segment = audience === "premium"
      ? "Premium members"
      : audience === "free"
        ? "Free members"
        : audience === "inactive"
          ? "Koli Saptapadi members"
          : "Koli Saptapadi members";
    const titleByType = {
      offer: `${promotion} - Special Offer`,
      festival: `${promotion} - Festival Special`,
      event: `${promotion} - Event Update`,
      general: `${promotion} at Koli Saptapadi`
    };
    return {
      title: (titleByType[campaignType] || titleByType.general).slice(0, 100),
      message: `Hi {first_name}, discover ${promotion} for ${segment}. Open Koli Saptapadi to view the details.`.slice(0, 1000)
    };
  }

  async preview({ audience, randomCount, campaignType, promotion, title, message }) {
    const audienceStats = await marketingNotificationRepository.getAudienceStats(audience);
    const samples = await marketingNotificationRepository.getAudienceSamples(
      audience,
      Math.min(3, audienceStats.total)
    );
    return {
      success: 1,
      data: {
        audience,
        campaign_type: campaignType,
        total_users: audienceStats.total,
        audience_users_with_token: audienceStats.withFcmToken,
        selected_users: audience === "random"
          ? Math.min(randomCount, audienceStats.total)
          : audienceStats.total,
        sample_messages: samples.map((recipient) =>
          this.buildMessage(recipient, { campaignType, promotion, title, message })
        ),
        note: audience === "random"
          ? "Preview samples are illustrative; a new random sample is selected when you launch."
          : "Only the preview is generated. Nothing is sent or saved."
      }
    };
  }

  async send({ audience, randomCount, campaignType, promotion, title, message, imageUrl }) {
    const recipients = await marketingNotificationRepository.getRecipients(audience, randomCount);
    let pushSent = 0;
    let pushFailed = 0;
    let withoutDeviceToken = 0;

    for (let index = 0; index < recipients.length; index += 10) {
      const batch = recipients.slice(index, index + 10);
      const results = await Promise.all(batch.map(async (recipient) => {
        const token = this.normalizeToken(recipient.fcm_token);
        if (!token) return "missing_token";

        const personalized = this.buildMessage(recipient, {
          campaignType,
          promotion,
          title,
          message
        });
        try {
          await marketingFcmService.send(
            token,
            personalized.title,
            personalized.message,
            imageUrl,
            campaignType
          );
          return "sent";
        } catch (error) {
          console.error(`[marketing-promotions] FCM send failed: ${error.message}`);
          return "failed";
        }
      }));

      pushSent += results.filter((result) => result === "sent").length;
      pushFailed += results.filter((result) => result === "failed").length;
      withoutDeviceToken += results.filter((result) => result === "missing_token").length;
    }

    return {
      success: 1,
      data: {
        audience,
        campaign_type: campaignType,
        total_users: recipients.length,
        selected_users: recipients.length,
        sendable_users: pushSent + pushFailed,
        push_sent: pushSent,
        push_failed: pushFailed,
        without_device_token: withoutDeviceToken,
        persistent_history: false
      }
    };
  }

  buildMessage(recipient, { campaignType, promotion, title, message }) {
    const firstName = String(recipient.first_name || "").trim() || "there";
    const replacements = {
      first_name: firstName,
      promotion,
      segment: recipient.user_segment || "Member",
      campaign_type: campaignType
    };
    const render = (template) => template.replace(
      /\{(first_name|promotion|segment|campaign_type)\}/gi,
      (_match, key) => replacements[key.toLowerCase()]
    );
    const callToActions = [
      "Open the app to learn more.",
      "Explore the details in Koli Saptapadi.",
      "Tap to discover this promotion today."
    ];
    const variantIndex = Math.abs(parseInt(recipient.id, 10) || 0) % callToActions.length;
    return {
      title: render(title).trim().slice(0, 100),
      message: `${render(message).trim()} ${callToActions[variantIndex]}`.slice(0, 1000)
    };
  }

  normalizeToken(token) {
    if (typeof token !== "string") return "";
    const normalized = token.trim().replace(/^["']+|["']+$/g, "");
    return ["", "null", "undefined"].includes(normalized.toLowerCase()) ? "" : normalized;
  }
}

module.exports = new MarketingNotificationService();
