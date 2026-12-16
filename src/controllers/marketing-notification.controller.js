const marketingNotificationService = require("../services/marketing-notification.service");
const cloudflareService = require("../services/cloudflare.service");
const { optimizeImage } = require("../utils/imageOptimizer");
const { randomBytes } = require("crypto");
const sharp = require("sharp");

function parseRequest(body) {
  const audienceOptions = ["all", "random", "free", "premium", "inactive"];
  const campaignTypes = ["offer", "festival", "event", "general"];
  const audience = body.audience;
  const campaignType = body.campaign_type;
  const promotion = typeof body.promotion === "string" ? body.promotion.trim() : "";
  const autoCopy = marketingNotificationService.generateCopy(audience, campaignType, promotion);
  const title = typeof body.title === "string" && body.title.trim()
    ? body.title.trim()
    : autoCopy.title;
  const message = typeof body.message === "string" && body.message.trim()
    ? body.message.trim()
    : autoCopy.message;
  const imageUrl = body.image_url === undefined || body.image_url === null || body.image_url === ""
    ? null
    : typeof body.image_url === "string" ? body.image_url.trim() : "";
  const randomCount = body.random_count === undefined ? null : Number(body.random_count);

  if (!audienceOptions.includes(audience)) {
    return { error: "Choose all, random, free, premium, or inactive users" };
  }
  if (!campaignTypes.includes(campaignType)) {
    return { error: "Choose a valid promotion type" };
  }
  if (!promotion || promotion.length > 120) {
    return { error: "Promotion or event name is required and must be 120 characters or fewer" };
  }
  if (!title || title.length > 100) {
    return { error: "Title is required and must be 100 characters or fewer" };
  }
  if (!message || message.length > 1000 || !/\{first_name\}/i.test(message)) {
    return { error: "Message must be 1,000 characters or fewer and include {first_name}" };
  }
  const allowedVariables = new Set(["first_name", "promotion", "segment", "campaign_type"]);
  const placeholders = `${title} ${message}`.match(/\{[^}]*\}/g) || [];
  if (placeholders.some((placeholder) =>
    !allowedVariables.has(placeholder.slice(1, -1).toLowerCase())
  )) {
    return { error: "Use only {first_name}, {promotion}, {segment}, and {campaign_type} placeholders" };
  }
  if (audience === "random" && (!Number.isInteger(randomCount) || randomCount < 1 || randomCount > 5000)) {
    return { error: "Random audience size must be from 1 to 5,000 users" };
  }
  if (imageUrl !== null && (!imageUrl || imageUrl.length > 2048 || !/^https:\/\/\S+$/i.test(imageUrl))) {
    return { error: "Image URL must be a valid HTTPS URL" };
  }
  return {
    value: {
      audience,
      campaignType,
      promotion,
      title,
      message,
      imageUrl,
      randomCount
    }
  };
}

class MarketingNotificationController {
  async preview(req, res) {
    const parsed = parseRequest(req.body || {});
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    try {
      return res.status(200).json(await marketingNotificationService.preview(parsed.value));
    } catch (error) {
      console.error("Marketing promotion preview error:", error.message);
      return res.status(500).json({ error: "Failed to preview promotional notification" });
    }
  }

  async send(req, res) {
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: "Confirm the promotional notification before launch" });
    }
    const parsed = parseRequest(req.body || {});
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    try {
      return res.status(200).json(await marketingNotificationService.send(parsed.value));
    } catch (error) {
      console.error("Marketing promotion send error:", error.message);
      return res.status(500).json({ error: "Failed to send promotional notification" });
    }
  }

  async uploadImage(req, res) {
    if (!req.file) {
      return res.status(400).json({ error: "Choose an image to upload" });
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(req.file.mimetype)) {
      return res.status(400).json({ error: "Image must be JPEG, PNG or WebP" });
    }

    try {
      let metadata;
      try {
        metadata = await sharp(req.file.buffer).metadata();
      } catch {
        return res.status(400).json({ error: "Image file is invalid or corrupted" });
      }
      if (!["jpeg", "png", "webp"].includes(metadata.format)) {
        return res.status(400).json({ error: "Image must be a valid JPEG, PNG or WebP file" });
      }

      const optimized = await optimizeImage(req.file.buffer, {
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 82,
        format: "webp"
      });
      const key = `marketing_promotions/${randomBytes(16).toString("hex")}.${optimized.ext}`;
      const imageUrl = await cloudflareService.uploadBuffer(optimized.buffer, key, optimized.mime);
      return res.json({ image_url: imageUrl });
    } catch (error) {
      console.error("Marketing promotion image upload error:", error.message);
      return res.status(500).json({ error: "Failed to upload promotional image" });
    }
  }
}

module.exports = new MarketingNotificationController();
