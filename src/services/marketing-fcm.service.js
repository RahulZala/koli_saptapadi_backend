const crypto = require("crypto");
const env = require("../config/env");

let cachedAccessToken = null;
let accessTokenExpiresAt = 0;

class MarketingFcmService {
  async send(token, title, body, imageUrl, campaignType) {
    const accessToken = await this.getAccessToken();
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
            data: {
              type: "promotion",
              campaign_type: campaignType
            },
            android: {
              notification: {
                channel_id: "com.kolisaptpadi"
              }
            }
          }
        })
      }
    );

    if (!response.ok) {
      const details = await response.text();
      throw new Error(`Firebase Cloud Messaging returned ${response.status}: ${details}`);
    }
    return response.json();
  }

  async getAccessToken() {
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
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${unsignedAssertion}.${signature}`
      })
    });
    const result = await response.json();
    if (!response.ok || !result.access_token) {
      throw new Error(
        `Firebase authorization failed (${response.status}): ${result.error_description || result.error || "No access token returned"}`
      );
    }

    cachedAccessToken = result.access_token;
    accessTokenExpiresAt = Date.now() + Math.max((result.expires_in - 60) * 1000, 0);
    return cachedAccessToken;
  }
}

module.exports = new MarketingFcmService();
