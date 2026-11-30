const assert = require("assert");
const env = require("../src/config/env");
const repository = require("../src/repositories/subscription.repository");
const service = require("../src/services/phonepe.service");

const originalFetch = global.fetch;
const originalConsoleError = console.error;
const originals = {
  getPlanById: repository.getPlanById,
  createPendingOrder: repository.createPendingOrder,
  failPendingOrder: repository.failPendingOrder,
  getOrder: repository.getOrder,
  completePhonePePayment: repository.completePhonePePayment
};
const envOriginals = {
  PHONEPE_MODE: env.PHONEPE_MODE,
  PHONEPE_SANDBOX_CLIENT_ID: env.PHONEPE_SANDBOX_CLIENT_ID,
  PHONEPE_SANDBOX_CLIENT_SECRET: env.PHONEPE_SANDBOX_CLIENT_SECRET,
  PHONEPE_SANDBOX_CLIENT_VERSION: env.PHONEPE_SANDBOX_CLIENT_VERSION,
  PHONEPE_SANDBOX_MERCHANT_ID: env.PHONEPE_SANDBOX_MERCHANT_ID,
  PHONEPE_SANDBOX_API_BASE_URL: env.PHONEPE_SANDBOX_API_BASE_URL,
  PHONEPE_SANDBOX_AUTH_URL: env.PHONEPE_SANDBOX_AUTH_URL,
  PHONEPE_PRODUCTION_CLIENT_ID: env.PHONEPE_PRODUCTION_CLIENT_ID,
  PHONEPE_PRODUCTION_CLIENT_SECRET: env.PHONEPE_PRODUCTION_CLIENT_SECRET,
  PHONEPE_PRODUCTION_CLIENT_VERSION: env.PHONEPE_PRODUCTION_CLIENT_VERSION,
  PHONEPE_PRODUCTION_MERCHANT_ID: env.PHONEPE_PRODUCTION_MERCHANT_ID,
  PHONEPE_PRODUCTION_API_BASE_URL: env.PHONEPE_PRODUCTION_API_BASE_URL,
  PHONEPE_PRODUCTION_AUTH_URL: env.PHONEPE_PRODUCTION_AUTH_URL,
  NODE_ENV: env.NODE_ENV,
  PHONEPE_DEV_REDIRECT_URL: env.PHONEPE_DEV_REDIRECT_URL,
  PHONEPE_PROD_REDIRECT_URL: env.PHONEPE_PROD_REDIRECT_URL
};

function response(body, status, contentType = "application/json") {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status < 400,
    status,
    headers: { get: (name) => name.toLowerCase() === "content-type" ? contentType : null },
    text: async () => text
  };
}

async function run() {
  const calls = [];
  let completedPayment = null;
  let statusAmount = 1250;
  let phonepeState = "COMPLETED";
  let orderFailure = null;
  let authorizationFailure = null;

  Object.assign(env, {
    PHONEPE_MODE: "sandbox",
    PHONEPE_SANDBOX_CLIENT_ID: "sandbox-client",
    PHONEPE_SANDBOX_CLIENT_SECRET: "sandbox-secret",
    PHONEPE_SANDBOX_CLIENT_VERSION: "1",
    PHONEPE_SANDBOX_MERCHANT_ID: "sandbox-merchant",
    NODE_ENV: "development",
    PHONEPE_DEV_REDIRECT_URL: "https://app.example.com/api/phonepe/redirect",
    PHONEPE_PROD_REDIRECT_URL: "https://prod.example.com/api/phonepe/redirect"
  });
  repository.getPlanById = async () => ({ id: 2, price: "12.50" });
  repository.createPendingOrder = async (...args) => calls.push(["createPendingOrder", ...args]);
  repository.failPendingOrder = async (id) => calls.push(["failPendingOrder", id]);
  repository.getOrder = async (id, userId) => ({
    id,
    user_id: userId,
    amount: "12.50",
    status: "pending"
  });
  repository.completePhonePePayment = async (payment) => {
    completedPayment = payment;
    return true;
  };
  console.error = () => {};
  global.fetch = async (url, options) => {
    calls.push(["fetch", url, options]);
    if (url.endsWith("/v1/oauth/token")) {
      if (authorizationFailure) {
        return response(
          authorizationFailure.body,
          authorizationFailure.status,
          authorizationFailure.contentType
        );
      }
      return response({ access_token: "test-access-token", expires_in: 3600 }, 200);
    }
    if (url.endsWith("/checkout/v2/sdk/order")) {
      if (orderFailure) {
        return response(orderFailure.body, orderFailure.status);
      }
      return response({
        orderId: "phonepe-sdk-order-1",
        state: "PENDING",
        expireAt: Date.now() + 1200000,
        token: "sdk-order-token"
      }, 200);
    }
    if (url.includes("/checkout/v2/order/")) {
      return response({
        orderId: "phonepe-sdk-order-1",
        state: phonepeState,
        amount: statusAmount,
        paymentDetails: [{
          transactionId: "phonepe-txn-1",
          paymentMode: "UPI",
          state: phonepeState
        }]
      }, 200);
    }
    throw new Error(`Unexpected PhonePe URL: ${url}`);
  };

  const created = await service.createOrder(8, 2);
  assert.strictEqual(created.success, 1);
  assert.strictEqual(created.data.amount, 1250);
  assert.strictEqual(created.data.mode, "sandbox");
  assert.strictEqual(created.data.payment_gateway, "phonepe");
  assert.strictEqual(created.data.sdk_order_id, "phonepe-sdk-order-1");
  assert.strictEqual(created.data.order_token, "sdk-order-token");
  assert.strictEqual(created.data.merchant_id, "sandbox-merchant");
  assert.strictEqual(created.data.environment, "SANDBOX");
  assert.strictEqual(calls[0][0], "createPendingOrder");
  assert.strictEqual(calls[0].length, 5);
  assert.match(calls[0][4], /^KOLI_/);
  assert.strictEqual(calls.find((call) => call[0] === "fetch")[1],
    "https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token");
  const payCall = calls.find((call) => call[0] === "fetch" && call[1].endsWith("/checkout/v2/sdk/order"));
  assert.strictEqual(payCall[2].headers.Authorization, "O-Bearer test-access-token");
  const createOrderBody = JSON.parse(payCall[2].body);
  assert.strictEqual(createOrderBody.amount, 1250);
  assert.strictEqual(createOrderBody.paymentFlow.type, "PG_CHECKOUT");
  assert.strictEqual(
    createOrderBody.paymentFlow.merchantUrls.redirectUrl,
    "https://app.example.com/api/phonepe/redirect"
  );

  orderFailure = {
    status: 401,
    body: {
      success: false,
      code: "INVALID_CLIENT",
      message: "Client credentials are invalid"
    }
  };
  const rejected = await service.createOrder(8, 2);
  assert.strictEqual(rejected.success, 0);
  assert.strictEqual(rejected.error_code, "INVALID_CLIENT");
  assert.strictEqual(rejected.error_stage, "sdk_order");
  assert.strictEqual(
    rejected.message,
    "PhonePe payments are currently under review. Please contact the administrator for assistance."
  );
  assert(calls.some((call) => call[0] === "failPendingOrder"));
  orderFailure = null;

  service.cachedToken = null;
  authorizationFailure = {
    status: 500,
    contentType: null,
    body: "<html>upstream error</html>"
  };
  for (let attempt = 0; attempt < 6; attempt++) {
    const authRejected = await service.createOrder(8, 2);
    assert.strictEqual(authRejected.success, 0);
    assert.strictEqual(authRejected.error_code, "HTTP_500");
    assert.strictEqual(authRejected.error_stage, "authorization");
    assert.strictEqual(authRejected.error_http_status, 500);
    assert.strictEqual(authRejected.error_content_type, "unknown");
    assert.strictEqual(
      authRejected.message,
      "PhonePe is temporarily unavailable. Please wait a little and try again."
    );
  }
  authorizationFailure = null;
  service.cachedToken = null;

  const verified = await service.checkOrderStatus(8, created.data.order_id);
  assert.strictEqual(verified.success, 1);
  assert.strictEqual(verified.data.status, "success");
  assert.strictEqual(completedPayment.transactionId, "phonepe-txn-1");
  assert.strictEqual(completedPayment.paymentMethod, "UPI");

  const legacyOrder = await service.checkOrderStatus(8, "razorpay-order-1");
  assert.strictEqual(legacyOrder.success, 0);
  assert.strictEqual(legacyOrder.message, "Invalid order");

  phonepeState = "PENDING";
  completedPayment = null;
  const pending = await service.checkOrderStatus(8, created.data.order_id);
  assert.strictEqual(pending.success, 1);
  assert.strictEqual(pending.data.status, "pending");
  assert.strictEqual(completedPayment, null);

  phonepeState = "FAILED";
  const failed = await service.checkOrderStatus(8, created.data.order_id);
  assert.strictEqual(failed.success, 1);
  assert.strictEqual(failed.data.status, "failed");
  assert(calls.some((call) => call[0] === "failPendingOrder"));

  phonepeState = "COMPLETED";
  statusAmount = 1249;
  completedPayment = null;
  const mismatch = await service.checkOrderStatus(8, created.data.order_id);
  assert.strictEqual(mismatch.success, 0);
  assert.strictEqual(completedPayment, null, "amount mismatch must not activate a subscription");

  Object.assign(env, {
    NODE_ENV: "production",
    PHONEPE_MODE: "production",
    PHONEPE_PRODUCTION_CLIENT_ID: "production-client",
    PHONEPE_PRODUCTION_CLIENT_SECRET: "production-secret",
    PHONEPE_PRODUCTION_CLIENT_VERSION: "1",
    PHONEPE_PRODUCTION_MERCHANT_ID: "production-merchant"
  });
  const productionConfig = service.getConfig();
  assert.strictEqual(productionConfig.baseUrl, "https://api.phonepe.com/apis/pg");
  assert.strictEqual(productionConfig.authUrl,
    "https://api.phonepe.com/apis/identity-manager/v1/oauth/token");
  assert.strictEqual(productionConfig.redirectUrl,
    "https://prod.example.com/api/phonepe/redirect");

  Object.assign(env, {
    PHONEPE_PRODUCTION_CLIENT_ID: "",
    PHONEPE_PRODUCTION_CLIENT_SECRET: "",
    PHONEPE_PRODUCTION_CLIENT_VERSION: ""
  });
  service.cachedToken = null;
  const pendingOrdersBeforeConfigFailure = calls.filter((call) => call[0] === "createPendingOrder").length;
  const providerCallsBeforeConfigFailure = calls.filter((call) => call[0] === "fetch").length;
  const unavailable = await service.createOrder(8, 2);
  assert.strictEqual(unavailable.success, 0);
  assert.strictEqual(
    unavailable.message,
    "PhonePe payments are currently under review. Please contact the administrator for assistance."
  );
  assert.strictEqual(unavailable.error_code, "PHONEPE_CONFIGURATION_ERROR");
  assert.strictEqual(unavailable.error_stage, "configuration");
  assert.strictEqual(
    calls.filter((call) => call[0] === "createPendingOrder").length,
    pendingOrdersBeforeConfigFailure,
    "configuration errors must not create pending orders"
  );
  assert.strictEqual(
    calls.filter((call) => call[0] === "fetch").length,
    providerCallsBeforeConfigFailure,
    "configuration errors must not call PhonePe"
  );
}

run().then(() => {
  console.log("PhonePe sandbox order and server-side verification tests passed");
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  global.fetch = originalFetch;
  console.error = originalConsoleError;
  Object.assign(repository, originals);
  Object.assign(env, envOriginals);
});
