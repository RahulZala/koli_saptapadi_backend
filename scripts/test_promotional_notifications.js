const assert = require("node:assert/strict");
const pool = require("../src/config/database");
const marketingNotificationRepository = require("../src/repositories/marketing-notification.repository");
const marketingNotificationService = require("../src/services/marketing-notification.service");
const marketingFcmService = require("../src/services/marketing-fcm.service");
const marketingNotificationController = require("../src/controllers/marketing-notification.controller");

[
  "../src/services/notification.service",
  "../src/services/admin-notification.service",
  "../src/repositories/admin-notification.repository"
].forEach((modulePath) => {
  assert.equal(
    require.cache[require.resolve(modulePath)],
    undefined,
    `Marketing module must not load legacy module ${modulePath}`
  );
});

function createResponse() {
  return {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

async function run() {
  const originals = {
    execute: pool.execute,
    stats: marketingNotificationRepository.getAudienceStats,
    samples: marketingNotificationRepository.getAudienceSamples,
    recipients: marketingNotificationRepository.getRecipients,
    sendFcm: marketingFcmService.send,
    preview: marketingNotificationService.preview,
    send: marketingNotificationService.send,
    consoleError: console.error
  };

  try {
    const capturedSql = [];
    pool.execute = async (sql, params = []) => {
      capturedSql.push({ sql, params });
      assert.match(sql.trim(), /^SELECT/i, "Promotional audience queries must be read-only");
      if (sql.includes("with_fcm_token")) return [[{ total: 14, with_fcm_token: 14 }], null];
      if (sql.includes("COUNT(*)")) return [[{ total: 14 }], null];
      return [[{ id: 21, first_name: "Test", user_segment: "Premium", fcm_token: "sample-token" }], null];
    };

    const audienceStats = await marketingNotificationRepository.getAudienceStats("inactive");
    assert.deepEqual(audienceStats, { total: 14, withFcmToken: 14 });
    await marketingNotificationRepository.getAudienceSamples("premium", 3);
    await marketingNotificationRepository.getRecipients("random", 5);
    assert.match(capturedSql[0].sql, /u\.is_active = false/);
    assert.match(capturedSql[1].sql, /subscription_payments/);
    assert.match(capturedSql[1].sql, /'paid', 'success', 'captured', 'completed'/);
    assert.match(capturedSql[2].sql, /ORDER BY RANDOM\(\)/);
    assert.deepEqual(capturedSql[2].params, [5]);

    let controllerCalls = 0;
    marketingNotificationService.preview = async (input) => {
      controllerCalls++;
      assert.equal(input.promotion, "Diwali Special");
      return { success: 1, data: { selected_users: 3 } };
    };
    marketingNotificationService.send = async (input) => {
      controllerCalls++;
      assert.equal(input.audience, "premium");
      return { success: 1, data: { push_sent: 3 } };
    };
    const requestBody = {
      audience: "premium",
      campaign_type: "festival",
      promotion: "Diwali Special"
    };
    const invalidPreviewResponse = createResponse();
    await marketingNotificationController.preview({
      body: { ...requestBody, message: "Enjoy our festival." }
    }, invalidPreviewResponse);
    assert.equal(invalidPreviewResponse.statusCode, 400);
    assert.equal(controllerCalls, 0);

    const unconfirmedResponse = createResponse();
    await marketingNotificationController.send({
      body: { ...requestBody, confirmed: false }
    }, unconfirmedResponse);
    assert.equal(unconfirmedResponse.statusCode, 400);
    assert.equal(controllerCalls, 0);

    const previewResponse = createResponse();
    await marketingNotificationController.preview({ body: requestBody }, previewResponse);
    assert.equal(previewResponse.statusCode, 200);
    assert.equal(controllerCalls, 1);
    const sendResponse = createResponse();
    await marketingNotificationController.send({
      body: { ...requestBody, confirmed: true }
    }, sendResponse);
    assert.equal(sendResponse.statusCode, 200);
    assert.equal(controllerCalls, 2);
    marketingNotificationService.preview = originals.preview;
    marketingNotificationService.send = originals.send;

    const recipients = [
      { id: 21, first_name: "Asha", fcm_token: '"token-a"', user_segment: "Premium" },
      { id: 22, first_name: "Rahul", fcm_token: null, user_segment: "Free" },
      { id: 23, first_name: null, fcm_token: "token-fail", user_segment: "Free" }
    ];
    marketingNotificationRepository.getAudienceStats = async () => ({
      total: recipients.length,
      withFcmToken: 2
    });
    marketingNotificationRepository.getAudienceSamples = async () => recipients.slice(0, 2);
    marketingNotificationRepository.getRecipients = async () => recipients;

    const sent = [];
    marketingFcmService.send = async (...args) => {
      sent.push(args);
      if (args[0] === "token-fail") throw new Error("Expected test delivery failure");
    };
    console.error = () => {};

    const campaign = {
      audience: "premium",
      randomCount: null,
      campaignType: "festival",
      promotion: "Diwali Special",
      title: "{promotion} for {segment}",
      message: "Hi {first_name}, enjoy {promotion}."
    };
    const preview = await marketingNotificationService.preview(campaign);
    assert.equal(preview.data.sample_messages[0].message.startsWith("Hi Asha, enjoy Diwali Special."), true);
    assert.equal(sent.length, 0, "Preview must not send pushes");

    const result = await marketingNotificationService.send({
      ...campaign,
      imageUrl: "https://example.test/promo.webp"
    });
    assert.deepEqual(
      {
        push_sent: result.data.push_sent,
        push_failed: result.data.push_failed,
        sendable_users: result.data.sendable_users,
        without_device_token: result.data.without_device_token,
        persistent_history: result.data.persistent_history
      },
      { push_sent: 1, push_failed: 1, sendable_users: 2, without_device_token: 1, persistent_history: false }
    );
    assert.equal(sent.length, 2);
    assert.equal(sent[0][0], "token-a");
    assert.equal(sent[0][1], "Diwali Special for Premium");
    assert.match(sent[0][2], /^Hi Asha, enjoy Diwali Special\./);
    assert.equal(sent[0][3], "https://example.test/promo.webp");
    assert.equal(sent[0][4], "festival");
    assert.match(sent[1][2], /^Hi there, enjoy Diwali Special\./);

    console.log("Promotional notification tests passed");
  } finally {
    pool.execute = originals.execute;
    marketingNotificationRepository.getAudienceStats = originals.stats;
    marketingNotificationRepository.getAudienceSamples = originals.samples;
    marketingNotificationRepository.getRecipients = originals.recipients;
    marketingFcmService.send = originals.sendFcm;
    marketingNotificationService.preview = originals.preview;
    marketingNotificationService.send = originals.send;
    console.error = originals.consoleError;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
