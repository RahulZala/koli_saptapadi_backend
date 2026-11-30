const { randomUUID } = require("crypto");
const env = require("../config/env");
const subscriptionRepository = require("../repositories/subscription.repository");

class PhonePeApiError extends Error {
  constructor(message, { code, httpStatus, operation, contentType }) {
    super(message);
    this.name = "PhonePeApiError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.operation = operation;
    this.contentType = contentType;
  }
}

class PhonePeService {
  constructor() {
    this.cachedToken = null;
  }

  getConfig() {
    const mode = env.PHONEPE_MODE;
    if (mode !== "sandbox" && mode !== "production") {
      throw new Error("PHONEPE_MODE must be sandbox or production");
    }

    const prefix = mode === "production" ? "PHONEPE_PRODUCTION" : "PHONEPE_SANDBOX";
    const config = {
      mode,
      baseUrl: env[`${prefix}_API_BASE_URL`],
      authUrl: env[`${prefix}_AUTH_URL`],
      clientId: env[`${prefix}_CLIENT_ID`],
      clientSecret: env[`${prefix}_CLIENT_SECRET`],
      clientVersion: env[`${prefix}_CLIENT_VERSION`],
      merchantId: env[`${prefix}_MERCHANT_ID`],
      redirectUrl: env.PHONEPE_REDIRECT_URL
    };

    const missing = Object.entries({
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      clientVersion: config.clientVersion,
      merchantId: config.merchantId,
      redirectUrl: config.redirectUrl
    }).filter(([, value]) => !value).map(([key]) => key);

    if (missing.length) {
      throw new Error(`PhonePe ${mode} configuration is missing: ${missing.join(", ")}`);
    }

    for (const [name, value] of [["API base URL", config.baseUrl], ["auth URL", config.authUrl]]) {
      let endpoint;
      try {
        endpoint = new URL(value);
      } catch (error) {
        throw new Error(`PhonePe ${mode} ${name} must be a valid HTTPS URL`);
      }
      if (endpoint.protocol !== "https:") {
        throw new Error(`PhonePe ${mode} ${name} must use HTTPS`);
      }
    }

    let redirectUrl;
    try {
      redirectUrl = new URL(config.redirectUrl);
    } catch (error) {
      throw new Error("PHONEPE_REDIRECT_URL must be a valid HTTPS URL");
    }
    if (redirectUrl.protocol !== "https:") {
      throw new Error("PHONEPE_REDIRECT_URL must use HTTPS");
    }

    return config;
  }

  async requestJson(url, options, operation = "PhonePe API request") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal
      });
      const responseText = await response.text();
      let body;
      try {
        body = JSON.parse(responseText);
      } catch (error) {
        const contentType = response.headers.get("content-type") || "unknown";
        const isHttpError = !response.ok;
        throw new PhonePeApiError(
          isHttpError
            ? `PhonePe returned a non-JSON error (HTTP ${response.status})`
            : "PhonePe returned a successful response with invalid JSON",
          {
            code: isHttpError ? `HTTP_${response.status}` : "INVALID_RESPONSE",
            httpStatus: response.status,
            operation,
            contentType
          }
        );
      }

      if (!response.ok || body.success === false) {
        const code = body.code || body.errorCode || `HTTP_${response.status}`;
        const providerMessage = body.message || body.error || "PhonePe rejected the request";
        const message = String(providerMessage)
          .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
          .replace(/client_secret\s*[:=]\s*\S+/gi, "client_secret=[redacted]")
          .slice(0, 240);
        throw new PhonePeApiError(message, {
          code: String(code).slice(0, 80),
          httpStatus: response.status,
          operation
        });
      }
      return body;
    } catch (error) {
      if (error instanceof PhonePeApiError) {
        throw error;
      }

      const timedOut = error.name === "AbortError";
      throw new PhonePeApiError(
        timedOut ? "PhonePe request timed out" : "Could not connect to PhonePe",
        {
          code: timedOut ? "PHONEPE_TIMEOUT" : "PHONEPE_NETWORK_ERROR",
          operation
        }
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  async getAccessToken(config) {
    if (this.cachedToken && this.cachedToken.mode === config.mode &&
        this.cachedToken.expiresAt > Date.now()) {
      return this.cachedToken.value;
    }

    const body = new URLSearchParams({
      client_id: config.clientId,
      client_version: config.clientVersion,
      client_secret: config.clientSecret,
      grant_type: "client_credentials"
    });
    const token = await this.requestJson(config.authUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    }, "authorization");

    if (!token.access_token) {
      throw new Error("PhonePe authentication response did not contain an access token");
    }

    const expiresAt = token.expires_at
      ? Number(token.expires_at) * 1000
      : Date.now() + (Number(token.expires_in) || 600) * 1000;
    this.cachedToken = {
      mode: config.mode,
      value: token.access_token,
      expiresAt: expiresAt - 60000
    };
    return token.access_token;
  }

  async createOrder(userId, planId) {
    const plan = await subscriptionRepository.getPlanById(planId);
    if (!plan) {
      return { success: 0, message: "Invalid plan" };
    }

     return {
        success: 0,
        message: "PhonePe payments are currently under review. Please contact the administrator for assistance.",
        error_code: failure.code,
        error_stage: failure.operation
      };

    let config;
    try {
      config = this.getConfig();
    } catch (error) {
      const failure = {
        operation: "configuration",
        code: "PHONEPE_CONFIGURATION_ERROR",
        message: error.message
      };
      console.error("PhonePe configuration is unavailable:", failure);
      return {
        success: 0,
        message: "PhonePe payments are currently under review. Please contact the administrator for assistance.",
        error_code: failure.code,
        error_stage: failure.operation
      };
    }

    const planPrice = Number(plan.price);
    const amount = Math.round(planPrice * 100);
    if (!Number.isFinite(planPrice) || amount < 100 || !Number.isSafeInteger(amount)) {
      throw new Error("Subscription plan has an invalid payment amount");
    }

    const merchantOrderId = `KOLI_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    await subscriptionRepository.createPendingOrder(
      userId,
      planId,
      planPrice,
      merchantOrderId
    );

    try {
      const accessToken = await this.getAccessToken(config);
      const order = await this.requestJson(`${config.baseUrl}/checkout/v2/sdk/order`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `O-Bearer ${accessToken}`
        },
        body: JSON.stringify({
          merchantOrderId,
          amount,
          expireAfter: 1200,
          paymentFlow: {
            type: "PG_CHECKOUT",
            merchantUrls: { redirectUrl: config.redirectUrl }
          }
        })
      }, "sdk_order");

      if (!order.orderId || !order.token) {
        throw new Error("PhonePe SDK order response did not contain an order ID and token");
      }

      return {
        success: 1,
        data: {
          order_id: merchantOrderId,
          merchant_order_id: merchantOrderId,
          sdk_order_id: order.orderId,
          order_token: order.token,
          amount,
          currency: "INR",
          merchant_id: config.merchantId,
          flow_id: String(userId),
          environment: config.mode === "production" ? "RELEASE" : "SANDBOX",
          payment_gateway: "phonepe",
          mode: config.mode
        }
      };
    } catch (error) {
      try {
        await subscriptionRepository.failPendingOrder(merchantOrderId);
      } catch (databaseError) {
        console.error("Could not mark failed PhonePe order in the database:", {
          orderId: merchantOrderId,
          message: databaseError.message
        });
      }

      const failure = {
        orderId: merchantOrderId,
        operation: error.operation || "order_creation",
        code: error.code || "PHONEPE_REQUEST_FAILED",
        httpStatus: error.httpStatus || null,
        contentType: error.contentType || null,
        message: error.message
      };
      const isTemporaryFailure =
        (failure.httpStatus && (failure.httpStatus === 429 || failure.httpStatus >= 500)) ||
        failure.code === "PHONEPE_TIMEOUT" ||
        failure.code === "PHONEPE_NETWORK_ERROR";
      const userMessage = isTemporaryFailure
        ? "PhonePe is temporarily unavailable. Please wait a little and try again."
        : `Unable to start PhonePe payment: ${error.message}`;
      console.error("PhonePe order creation failed:", failure);
      return {
        success: 0,
        message: userMessage,
        error_code: failure.code,
        error_stage: failure.operation,
        ...(failure.httpStatus ? { error_http_status: failure.httpStatus } : {}),
        ...(failure.contentType ? { error_content_type: failure.contentType } : {})
      };
    }
  }

  async checkOrderStatus(userId, merchantOrderId) {
    if (typeof merchantOrderId !== "string" || !merchantOrderId.startsWith("KOLI_")) {
      return { success: 0, message: "Invalid order" };
    }

    const order = await subscriptionRepository.getOrder(merchantOrderId, userId);
    if (!order) {
      return { success: 0, message: "Invalid order" };
    }
    if (order.status === "success") {
      return {
        success: 1,
        message: "Payment completed",
        data: { order_id: merchantOrderId, status: "success", phonepe_status: "COMPLETED" }
      };
    }
    if (order.status === "failed") {
      return {
        success: 1,
        message: "Payment failed",
        data: { order_id: merchantOrderId, status: "failed", phonepe_status: "FAILED" }
      };
    }
    if (order.status !== "pending") {
      return { success: 0, message: "Payment order is no longer pending" };
    }

    const config = this.getConfig();
    const accessToken = await this.getAccessToken(config);
    const status = await this.requestJson(
      `${config.baseUrl}/checkout/v2/order/${encodeURIComponent(merchantOrderId)}/status?details=true`,
      {
        method: "GET",
        headers: { Authorization: `O-Bearer ${accessToken}` }
      },
      "order_status"
    );

    if (status.merchantOrderId && status.merchantOrderId !== merchantOrderId) {
      return { success: 0, message: "PhonePe order verification failed" };
    }
    if (status.state === "PENDING") {
      return {
        success: 1,
        message: "Payment is pending",
        data: { order_id: merchantOrderId, status: "pending", phonepe_status: status.state }
      };
    }
    if (status.state === "FAILED") {
      await subscriptionRepository.failPendingOrder(merchantOrderId);
      return {
        success: 1,
        message: "Payment failed",
        data: { order_id: merchantOrderId, status: "failed", phonepe_status: status.state }
      };
    }
    if (status.state !== "COMPLETED") {
      return { success: 0, message: "PhonePe returned an unrecognized payment status" };
    }

    const expectedAmount = Math.round(Number(order.amount) * 100);
    if (!Number.isSafeInteger(expectedAmount) || Number(status.amount) !== expectedAmount) {
      console.error("PhonePe payment amount mismatch for order:", merchantOrderId);
      return { success: 0, message: "PhonePe payment verification failed" };
    }

    const payment = Array.isArray(status.paymentDetails)
      ? status.paymentDetails.find((detail) => detail.state === "COMPLETED")
      : null;
    const transactionId = payment && payment.transactionId;
    if (!transactionId) {
      console.error("PhonePe completed order has no transaction ID:", merchantOrderId);
      return { success: 0, message: "PhonePe payment verification failed" };
    }

    const completed = await subscriptionRepository.completePhonePePayment({
      merchantOrderId,
      userId,
      transactionId,
      paymentMethod: payment.paymentMode || "PhonePe"
    });
    if (!completed) {
      return { success: 0, message: "Payment could not be applied to this order" };
    }

    return {
      success: 1,
      message: "Payment completed",
      data: {
        order_id: merchantOrderId,
        status: "success",
        phonepe_status: status.state,
        transaction_id: transactionId
      }
    };
  }

  async verifyAndSubscribe(userId, merchantOrderId) {
    const result = await this.checkOrderStatus(userId, merchantOrderId);
    if (!result.success || result.data.status === "success") {
      return {
        ...result,
        message: result.data && result.data.status === "success"
          ? "Subscribed successfully"
          : result.message
      };
    }

    return {
      success: 0,
      message: result.data.status === "failed" ? "PhonePe payment failed" : "PhonePe payment is still pending",
      data: result.data
    };
  }
}

module.exports = new PhonePeService();
