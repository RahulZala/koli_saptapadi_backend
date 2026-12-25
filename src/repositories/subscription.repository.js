const pool = require("../config/database");

class SubscriptionRepository {
  async getPlans() {
    const [rows] = await pool.execute(
      "SELECT id, name, price, validity_days, profile_views FROM subscription_plans"
    );
    return rows;
  }

  async getPlanById(planId) {
    const [rows] = await pool.execute(
      "SELECT id, name, price, validity_days, profile_views FROM subscription_plans WHERE id = $1",
      [planId]
    );
    return rows[0] || null;
  }

  async createTrialSubscription(userId) {
    const [checkSub] = await pool.execute(
      "SELECT id FROM user_subscriptions WHERE user_id = $1",
      [userId]
    );

    if (checkSub.length === 0) {
      const startDate = new Date().toISOString().split("T")[0];
      const endDateObj = new Date();
      endDateObj.setDate(endDateObj.getDate() + 7);
      const endDate = endDateObj.toISOString().split("T")[0];

      await pool.execute(
        "INSERT INTO user_subscriptions (user_id, plan_id, start_date, end_date, remaining_interests, is_active) VALUES ($1, 1, $2, $3, 5, 1)",
        [userId, startDate, endDate]
      );
    }
  }

  async createPendingOrder(userId, planId, planPrice, merchantOrderId) {
    await pool.execute(
      "INSERT INTO subscription_payments (user_id, plan_id, amount, gateway_order_id, status) VALUES ($1, $2, $3, $4, 'pending')",
      [userId, planId, planPrice, merchantOrderId]
    );
  }

  async createAdminManualPayment({ userId, planId, gatewayOrderId, transactionReference }) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const userResult = await client.query(
        "SELECT id FROM users WHERE id = $1 AND is_active = true FOR UPDATE",
        [userId]
      );
      if (!userResult.rows.length) {
        await client.query("ROLLBACK");
        return { error: "user_not_found" };
      }

      const planResult = await client.query(
        "SELECT id, name, price, validity_days, profile_views FROM subscription_plans WHERE id = $1 FOR SHARE",
        [planId]
      );
      const plan = planResult.rows[0];
      if (!plan) {
        await client.query("ROLLBACK");
        return { error: "plan_not_found" };
      }
      if (!Number.isFinite(Number(plan.price)) || Number(plan.price) <= 0) {
        await client.query("ROLLBACK");
        return { error: "plan_not_paid" };
      }

      const paymentResult = await client.query(
        `INSERT INTO subscription_payments
           (user_id, plan_id, amount, gateway_order_id, gateway_transaction_id, payment_method, status)
         VALUES ($1, $2, $3, $4, $5, 'online', 'success')
         RETURNING id, user_id, plan_id, amount, gateway_order_id, gateway_transaction_id, payment_method, status, created_at`,
        [userId, plan.id, plan.price, gatewayOrderId, transactionReference]
      );
      const subscription = await this.activateOrExtendSubscription(
        userId,
        plan.id,
        plan.validity_days,
        plan.profile_views,
        client
      );

      await client.query("COMMIT");
      return {
        payment: paymentResult.rows[0],
        plan_name: plan.name,
        subscription
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getOrder(orderId, userId) {
    const [rows] = await pool.execute(
      "SELECT * FROM subscription_payments WHERE gateway_order_id = $1 AND user_id = $2",
      [orderId, userId]
    );
    return rows[0] || null;
  }

  async failPendingOrder(orderId) {
    await pool.execute(
      "UPDATE subscription_payments SET status = 'failed' WHERE gateway_order_id = $1 AND status = 'pending'",
      [orderId]
    );
  }

  async cancelOrder(orderId, userId) {
    const [rows] = await pool.execute(
      "SELECT * FROM subscription_payments WHERE gateway_order_id = $1 AND user_id = $2 AND status = 'pending'",
      [orderId, userId]
    );
    if (rows.length === 0) return false;

    await pool.execute(
      "UPDATE subscription_payments SET status = 'failed' WHERE gateway_order_id = $1",
      [orderId]
    );
    return true;
  }

  async getPaymentHistory(userId) {
    const [rows] = await pool.execute(
      `SELECT 
        sp.id, sp.user_id, sp.amount, sp.payment_method, sp.gateway_transaction_id AS payment_id, sp.status, sp.created_at,
        sp.gateway_order_id, sp.gateway_transaction_id,
        sp.gateway_order_id AS razorpay_order_id, sp.gateway_transaction_id AS razorpay_payment_id,
        p.name AS plan_name, p.validity_days, p.profile_views
      FROM subscription_payments sp
      INNER JOIN subscription_plans p ON p.id = sp.plan_id
      WHERE sp.user_id = $1
      ORDER BY sp.id DESC`,
      [userId]
    );
    return rows;
  }

  async activateOrExtendSubscription(userId, planId, validityDays, profileViews, database = pool) {
    const parsedValidityDays = parseInt(validityDays, 10);
    const parsedProfileViews = parseInt(profileViews, 10);
    if (!Number.isSafeInteger(parsedValidityDays) || parsedValidityDays < 1 ||
        !Number.isSafeInteger(parsedProfileViews) || parsedProfileViews < 0) {
      throw new Error("Subscription plan benefits are invalid");
    }

    const subscriptionResult = await database.query(
      "SELECT * FROM user_subscriptions WHERE user_id = $1 AND is_active = 1 AND end_date >= CURRENT_DATE FOR UPDATE",
      [userId]
    );
    const subRows = subscriptionResult.rows;

    if (subRows.length > 0) {
      const activeSub = subRows[0];
      const today = new Date().toISOString().split("T")[0];
      const baseDateStr = activeSub.end_date > today ? activeSub.end_date : today;
      const baseDate = new Date(baseDateStr);
      baseDate.setDate(baseDate.getDate() + parsedValidityDays);
      const newEndDate = baseDate.toISOString().split("T")[0];
      const newProfileViews = Number(activeSub.remaining_interests || 0) + parsedProfileViews;

      await database.query(
        "UPDATE user_subscriptions SET end_date = $1, remaining_interests = $2, plan_id = $3 WHERE id = $4",
        [newEndDate, newProfileViews, planId,activeSub.id]
      );
      return {
        id: activeSub.id,
        end_date: newEndDate,
        remaining_interests: newProfileViews
      };
    } else {
      const startDate = new Date().toISOString().split("T")[0];
      const endDateObj = new Date();
      endDateObj.setDate(endDateObj.getDate() + parsedValidityDays);
      const endDate = endDateObj.toISOString().split("T")[0];

      const inserted = await database.query(
        `INSERT INTO user_subscriptions
           (user_id, plan_id, start_date, end_date, remaining_interests, is_active)
         VALUES ($1, $2, $3, $4, $5, 1)
         RETURNING id`,
        [userId, planId, startDate, endDate, parsedProfileViews]
      );
      return {
        id: inserted.rows[0]?.id,
        end_date: endDate,
        remaining_interests: parsedProfileViews
      };
    }
  }

  async completeGatewayPayment({ merchantOrderId, userId, transactionId, paymentMethod }) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const paymentResult = await client.query(
        "SELECT id, plan_id, status FROM subscription_payments WHERE gateway_order_id = $1 AND user_id = $2 FOR UPDATE",
        [merchantOrderId, userId]
      );
      const payment = paymentResult.rows[0];
      if (!payment) {
        await client.query("ROLLBACK");
        return false;
      }
      if (payment.status === "success") {
        await client.query("COMMIT");
        return true;
      }
      if (payment.status !== "pending") {
        await client.query("ROLLBACK");
        return false;
      }

      const planResult = await client.query(
        "SELECT id, validity_days, profile_views FROM subscription_plans WHERE id = $1",
        [payment.plan_id]
      );
      const plan = planResult.rows[0];
      if (!plan) {
        throw new Error("Subscription plan not found for completed payment");
      }

      await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
      await client.query(
        "UPDATE subscription_payments SET status = 'success', payment_method = $2, gateway_transaction_id = $1 WHERE id = $3",
        [transactionId, paymentMethod, payment.id]
      );

      await this.activateOrExtendSubscription(
        userId,
        plan.id,
        plan.validity_days,
        plan.profile_views,
        client
      );

      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async completePhonePePayment(payment) {
    return this.completeGatewayPayment(payment);
  }
}

module.exports = new SubscriptionRepository();
