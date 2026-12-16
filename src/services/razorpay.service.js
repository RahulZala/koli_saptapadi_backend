const { createHmac, randomUUID, timingSafeEqual } = require("crypto");
const env = require("../config/env");
const subscriptionRepository = require("../repositories/subscription.repository");

const API_BASE_URL = "https://api.razorpay.com/v1";

class RazorpayApiError extends Error {
  constructor(message, { code, httpStatus } = {}) {
    super(message);
    this.name = "RazorpayApiError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

class RazorpayService {
  getConfig() {
    const mode = String(env.RAZORPAY_MODE || "test").toLowerCase();
    if (mode !== "test" && mode !== "production") {
      throw new Error("RAZORPAY_MODE must be test or production");
    }

    const keyId = mode === "production"
      ? env.RAZORPAY_LIVE_KEY_ID || env.RAZORPAY_KEY_ID
      : env.RAZORPAY_TEST_KEY_ID || env.RAZORPAY_KEY_ID;
    const keySecret = mode === "production"
      ? env.RAZORPAY_LIVE_KEY_SECRET || env.RAZORPAY_KEY_SECRET
      : env.RAZORPAY_TEST_KEY_SECRET || env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      throw new Error("Razorpay Key ID and Key Secret are required");
    }

    const expectedPrefix = mode === "production" ? "rzp_live_" : "rzp_test_";
    if (!keyId.startsWith(expectedPrefix)) {
      throw new Error(`Razorpay key does not match ${mode} mode`);
    }

    return { mode, keyId, keySecret };
  }

  async requestJson(config, path, { method = "GET", body } = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`${API_BASE_URL}${path}`, {
        method,
        headers: {
          Authorization: `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64")}`,
          "Content-Type": "application/json"
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal
      });
      const responseText = await response.text();
      let payload;
      try {
        payload = JSON.parse(responseText);
      } catch {
        throw new RazorpayApiError(
          response.ok
            ? "Razorpay returned an invalid response"
            : `Razorpay request failed with HTTP ${response.status}`,
          { code: response.ok ? "INVALID_RESPONSE" : `HTTP_${response.status}`, httpStatus: response.status }
        );
      }

      if (!response.ok) {
        const providerError = payload.error || {};
        throw new RazorpayApiError(
          String(providerError.description || "Razorpay rejected the request").slice(0, 240),
          { code: providerError.code || `HTTP_${response.status}`, httpStatus: response.status }
        );
      }
      return payload;
    } catch (error) {
      if (error instanceof RazorpayApiError) throw error;
      const timedOut = error.name === "AbortError";
      throw new RazorpayApiError(
        timedOut ? "Razorpay request timed out" : "Could not connect to Razorpay",
        { code: timedOut ? "RAZORPAY_TIMEOUT" : "RAZORPAY_NETWORK_ERROR" }
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  async createOrder(userId, planId) {
    const plan = await subscriptionRepository.getPlanById(planId);
    if (!plan) return { success: 0, message: "Invalid plan" };

    const planPrice = Number(plan.price);
    const amount = Math.round(planPrice * 100);
    if (!Number.isFinite(planPrice) || amount < 100 || !Number.isSafeInteger(amount)) {
      throw new Error("Subscription plan has an invalid payment amount");
    }

    let config;
    try {
      config = this.getConfig();
    } catch (error) {
      console.error("Razorpay configuration is unavailable:", error.message);
      return {
        success: 0,
        message: "Online payments are temporarily unavailable. Please try again later.",
        error_code: "RAZORPAY_CONFIGURATION_ERROR"
      };
    }

    const receipt = `koli_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
    let remoteOrder;
    try {
      remoteOrder = await this.requestJson(config, "/orders", {
        method: "POST",
        body: {
          amount,
          currency: "INR",
          receipt,
          notes: { user_id: String(userId), plan_id: String(plan.id) }
        }
      });
      if (
        typeof remoteOrder.id !== "string" ||
        !remoteOrder.id.startsWith("order_") ||
        Number(remoteOrder.amount) !== amount ||
        remoteOrder.currency !== "INR"
      ) {
        throw new Error("Razorpay order response did not match the requested amount");
      }
    } catch (error) {
      console.error("Razorpay order creation failed:", {
        code: error.code || "RAZORPAY_ORDER_FAILED",
        httpStatus: error.httpStatus || null,
        message: error.message
      });
      return {
        success: 0,
        message: "Razorpay could not create the payment order. Please try again.",
        error_code: error.code || "RAZORPAY_ORDER_FAILED"
      };
    }

    await subscriptionRepository.createPendingOrder(
      userId,
      plan.id,
      planPrice,
      remoteOrder.id
    );

    return {
      success: 1,
      data: {
        order_id: remoteOrder.id,
        amount,
        currency: "INR",
        key_id: config.keyId,
        plan_name: plan.name,
        mode: config.mode
      }
    };
  }

  verifySignature(orderId, paymentId, signature, keySecret) {
    if (typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
    const expected = createHmac("sha256", keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest();
    const received = Buffer.from(signature, "hex");
    return received.length === expected.length && timingSafeEqual(received, expected);
  }

  async getLocalOrder(userId, orderId) {
    if (typeof orderId !== "string" || !/^order_[A-Za-z0-9]+$/.test(orderId)) return null;
    return subscriptionRepository.getOrder(orderId, userId);
  }

  paymentResult(status, message, orderId, details = {}) {
    return {
      success: 1,
      message,
      data: { order_id: orderId, status, ...details }
    };
  }

  async processPayment(config, order, payment) {
    const expectedAmount = Math.round(Number(order.amount) * 100);
    if (
      payment.order_id !== order.gateway_order_id ||
      !Number.isSafeInteger(expectedAmount) ||
      Number(payment.amount) !== expectedAmount ||
      payment.currency !== "INR"
    ) {
      console.error("Razorpay payment details did not match the local order:", order.gateway_order_id);
      return { success: 0, message: "Razorpay payment verification failed" };
    }

    let confirmedPayment = payment;
    if (confirmedPayment.status === "authorized") {
      try {
        confirmedPayment = await this.requestJson(
          config,
          `/payments/${encodeURIComponent(confirmedPayment.id)}/capture`,
          {
            method: "POST",
            body: { amount: expectedAmount, currency: "INR" }
          }
        );
      } catch (error) {
        console.error("Razorpay payment capture is pending:", {
          orderId: order.gateway_order_id,
          code: error.code || "RAZORPAY_CAPTURE_FAILED",
          message: error.message
        });
        return this.paymentResult("pending", "Payment authorization is awaiting capture confirmation", order.gateway_order_id);
      }
    }

    if (confirmedPayment.status !== "captured") {
      return this.paymentResult("pending", "Payment is awaiting confirmation", order.gateway_order_id);
    }

    const completed = await subscriptionRepository.completeGatewayPayment({
      merchantOrderId: order.gateway_order_id,
      userId: order.user_id,
      transactionId: confirmedPayment.id,
      paymentMethod: confirmedPayment.method || "online"
    });
    if (!completed) {
      return { success: 0, message: "Payment could not be applied to this order" };
    }

    return this.paymentResult("success", "Subscribed successfully", order.gateway_order_id, {
      payment_id: confirmedPayment.id
    });
  }

  async verifyAndSubscribe(userId, orderId, paymentId, signature) {
    const order = await this.getLocalOrder(userId, orderId);
    if (!order) return { success: 0, message: "Invalid order" };
    if (order.status === "success") {
      return this.paymentResult("success", "Subscribed successfully", orderId);
    }
    if (order.status !== "pending") {
      return this.paymentResult("failed", "Payment order is no longer pending", orderId);
    }
    if (typeof paymentId !== "string" || !/^pay_[A-Za-z0-9]+$/.test(paymentId)) {
      return { success: 0, message: "Invalid payment details" };
    }

    const config = this.getConfig();
    if (!this.verifySignature(order.gateway_order_id, paymentId, signature, config.keySecret)) {
      return { success: 0, message: "Razorpay payment signature verification failed" };
    }

    const payment = await this.requestJson(
      config,
      `/payments/${encodeURIComponent(paymentId)}`
    );
    if (payment.id !== paymentId) {
      return { success: 0, message: "Razorpay payment verification failed" };
    }
    return this.processPayment(config, order, payment);
  }

  async checkOrderStatus(userId, orderId) {
    const order = await this.getLocalOrder(userId, orderId);
    if (!order) return { success: 0, message: "Invalid order" };
    if (order.status === "success") {
      return this.paymentResult("success", "Payment completed", orderId);
    }
    if (order.status === "failed") {
      return this.paymentResult("failed", "Payment failed", orderId);
    }
    if (order.status !== "pending") {
      return { success: 0, message: "Payment order is no longer pending" };
    }

    const config = this.getConfig();
    const remoteOrder = await this.requestJson(
      config,
      `/orders/${encodeURIComponent(order.gateway_order_id)}`
    );
    const expectedAmount = Math.round(Number(order.amount) * 100);
    if (
      remoteOrder.id !== order.gateway_order_id ||
      Number(remoteOrder.amount) !== expectedAmount ||
      remoteOrder.currency !== "INR"
    ) {
      return { success: 0, message: "Razorpay order verification failed" };
    }

    const paymentList = await this.requestJson(
      config,
      `/orders/${encodeURIComponent(order.gateway_order_id)}/payments`
    );
    const payment = Array.isArray(paymentList.items)
      ? paymentList.items.find((item) => item.order_id === order.gateway_order_id && ["authorized", "captured"].includes(item.status))
      : null;
    if (!payment) {
      return this.paymentResult("pending", "Payment is awaiting confirmation", orderId);
    }
    return this.processPayment(config, order, payment);
  }
}

module.exports = new RazorpayService();
