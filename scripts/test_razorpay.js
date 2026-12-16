const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const env = require("../src/config/env");
const repository = require("../src/repositories/subscription.repository");
const service = require("../src/services/razorpay.service");

const originalFetch = global.fetch;
const originalConsoleError = console.error;
const loggedErrors = [];
const originals = {
  getPlanById: repository.getPlanById,
  createPendingOrder: repository.createPendingOrder,
  getOrder: repository.getOrder,
  completeGatewayPayment: repository.completeGatewayPayment
};
const envOriginals = {
  RAZORPAY_MODE: env.RAZORPAY_MODE,
  RAZORPAY_KEY_ID: env.RAZORPAY_KEY_ID,
  RAZORPAY_KEY_SECRET: env.RAZORPAY_KEY_SECRET,
  RAZORPAY_TEST_KEY_ID: env.RAZORPAY_TEST_KEY_ID,
  RAZORPAY_TEST_KEY_SECRET: env.RAZORPAY_TEST_KEY_SECRET,
  RAZORPAY_LIVE_KEY_ID: env.RAZORPAY_LIVE_KEY_ID,
  RAZORPAY_LIVE_KEY_SECRET: env.RAZORPAY_LIVE_KEY_SECRET
};

function response(payload, status = 200) {
  return {
    ok: status < 400,
    status,
    text: async () => JSON.stringify(payload)
  };
}

async function run() {
  const requests = [];
  const pendingOrders = [];
  const completedPayments = [];
  let localOrder = null;
  const testSecret = "test-key-secret";

  Object.assign(env, {
    RAZORPAY_MODE: "test",
    RAZORPAY_KEY_ID: "rzp_test_example",
    RAZORPAY_KEY_SECRET: testSecret,
    RAZORPAY_TEST_KEY_ID: "rzp_test_example",
    RAZORPAY_TEST_KEY_SECRET: testSecret,
    RAZORPAY_LIVE_KEY_ID: "",
    RAZORPAY_LIVE_KEY_SECRET: ""
  });
  repository.getPlanById = async () => ({
    id: 2,
    name: "Gold",
    price: "12.50",
    validity_days: 30,
    profile_views: 10
  });
  repository.createPendingOrder = async (...args) => {
    pendingOrders.push(args);
  };
  repository.getOrder = async (orderId, userId) => (
    localOrder && localOrder.gateway_order_id === orderId && localOrder.user_id === userId
      ? localOrder
      : null
  );
  repository.completeGatewayPayment = async (payment) => {
    completedPayments.push(payment);
    return true;
  };

  let paymentResponse = {
    id: "pay_test1",
    order_id: "order_test1",
    amount: 1250,
    currency: "INR",
    status: "captured",
    method: "upi"
  };
  global.fetch = async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith("/orders") && options.method === "POST") {
      const body = JSON.parse(options.body);
      assert.equal(body.amount, 1250);
      assert.equal(body.currency, "INR");
      assert.match(body.receipt, /^koli_[a-f0-9]{24}$/);
      return response({ id: "order_test1", amount: 1250, currency: "INR", status: "created" });
    }
    if (url.endsWith("/payments/pay_test1")) return response(paymentResponse);
    if (url.endsWith("/payments/pay_test2")) {
      return response({ ...paymentResponse, id: "pay_test2", status: "authorized" });
    }
    if (url.endsWith("/payments/pay_test2/capture") && options.method === "POST") {
      assert.deepEqual(JSON.parse(options.body), { amount: 1250, currency: "INR" });
      return response({ ...paymentResponse, id: "pay_test2", status: "captured" });
    }
    if (url.endsWith("/orders/order_test1")) {
      return response({ id: "order_test1", amount: 1250, currency: "INR", status: "paid" });
    }
    if (url.endsWith("/orders/order_test1/payments")) {
      return response({ items: [paymentResponse] });
    }
    throw new Error(`Unexpected Razorpay request: ${url}`);
  };
  console.error = (...args) => loggedErrors.push(args);
  const created = await service.createOrder(8, 2);
  assert.equal(created.success, 1);
  assert.equal(created.data.order_id, "order_test1");
  assert.equal(created.data.amount, 1250);
  assert.equal(created.data.key_id, "rzp_test_example");
  assert.equal(created.data.mode, "test");
  assert.equal(pendingOrders.length, 1);
  assert.deepEqual(pendingOrders[0].slice(0, 3), [8, 2, 12.5]);
  assert.equal(pendingOrders[0][3], "order_test1");
  const createRequest = requests[0];
  assert.equal(createRequest.url, "https://api.razorpay.com/v1/orders");
  assert.equal(
    createRequest.options.headers.Authorization,
    `Basic ${Buffer.from(`rzp_test_example:${testSecret}`).toString("base64")}`
  );

  localOrder = {
    user_id: 8,
    amount: "12.50",
    status: "pending",
    gateway_order_id: "order_test1"
  };
  const signature = createHmac("sha256", testSecret)
    .update("order_test1|pay_test1")
    .digest("hex");
  const verified = await service.verifyAndSubscribe(8, "order_test1", "pay_test1", signature);
  assert.equal(verified.success, 1);
  assert.equal(verified.data.status, "success");
  assert.deepEqual(completedPayments[0], {
    merchantOrderId: "order_test1",
    userId: 8,
    transactionId: "pay_test1",
    paymentMethod: "upi"
  });

  const requestsBeforeInvalidSignature = requests.length;
  const invalidSignature = await service.verifyAndSubscribe(
    8,
    "order_test1",
    "pay_test1",
    "0".repeat(64)
  );
  assert.equal(invalidSignature.success, 0);
  assert.equal(requests.length, requestsBeforeInvalidSignature);

  localOrder.status = "pending";
  paymentResponse = { ...paymentResponse, amount: 1200 };
  const completionsBeforeMismatch = completedPayments.length;
  const amountMismatch = await service.verifyAndSubscribe(8, "order_test1", "pay_test1", signature);
  assert.equal(amountMismatch.success, 0);
  assert.equal(completedPayments.length, completionsBeforeMismatch);

  paymentResponse = {
    id: "pay_test1",
    order_id: "order_test1",
    amount: 1250,
    currency: "INR",
    status: "captured",
    method: "upi"
  };
  const polled = await service.checkOrderStatus(8, "order_test1");
  assert.equal(polled.success, 1);
  assert.equal(polled.data.status, "success");

  const captureOrder = { ...localOrder, status: "pending" };
  repository.getOrder = async (orderId, userId) => (
    orderId === captureOrder.gateway_order_id && userId === captureOrder.user_id
      ? captureOrder
      : null
  );
  const captureSignature = createHmac("sha256", testSecret)
    .update("order_test1|pay_test2")
    .digest("hex");
  const captured = await service.verifyAndSubscribe(
    8,
    "order_test1",
    "pay_test2",
    captureSignature
  );
  assert.equal(captured.success, 1);
  assert.equal(captured.data.status, "success");
  assert(requests.some((request) => request.url.endsWith("/payments/pay_test2/capture")));

  env.RAZORPAY_MODE = "production";
  assert.throws(() => service.getConfig(), /does not match production mode/);
  env.RAZORPAY_KEY_ID = "rzp_live_example";
  assert.equal(service.getConfig().mode, "production");
}

run().then(() => {
  console.log("Razorpay order creation, signature, capture, and status tests passed");
}).catch((error) => {
  originalConsoleError(error);
  process.exitCode = 1;
}).finally(() => {
  global.fetch = originalFetch;
  console.error = originalConsoleError;
  Object.assign(repository, originals);
  Object.assign(env, envOriginals);
});
