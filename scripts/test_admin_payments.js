const assert = require("node:assert/strict");
const pool = require("../src/config/database");

const originalQuery = pool.query;
pool.query = async () => ({ rows: [] });
const controller = require("../src/controllers/admin.controller");
pool.query = originalQuery;
const subscriptionRepository = require("../src/repositories/subscription.repository");

function response() {
  return {
    statusCode: 200,
    body: null,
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
  const originalExecute = pool.execute;
  try {
    let captured;
    pool.execute = async (sql, params = []) => {
      captured = { sql, params };
      return [[{
        id: 21,
        user_id: 8,
        first_name: "Test",
        last_name: "Member",
        plan_name: "Gold",
        amount: 499,
        status: "success",
        total: 1
      }], null];
    };

    const listed = response();
    await controller.getPayments({
      query: {
        status: "success",
        plan_id: "2",
        search: "Test Member",
        page: "2",
        limit: "15",
        period: "custom",
        from: "2026-06-01",
        to: "2026-06-30"
      }
    }, listed);

    assert.equal(listed.statusCode, 200);
    assert.equal(listed.body.total, 1);
    assert.equal(listed.body.page, 2);
    assert.match(captured.sql, /LOWER\(p\.status\) = ANY\(\$1::text\[\]\)/);
    assert.match(captured.sql, /p\.plan_id = \$2/);
    assert.match(captured.sql, /u\.first_name ILIKE \$3/);
    assert.match(captured.sql, /p\.created_at >= \$4::date/);
    assert.match(captured.sql, /LIMIT \$6 OFFSET \$7/);
    assert.deepEqual(captured.params, [
      ["paid", "success", "captured", "completed"],
      2,
      "%Test Member%",
      "2026-06-01",
      "2026-06-30",
      15,
      15
    ]);

    const executeBeforeInvalidRequest = pool.execute;
    let invalidQueryCalled = false;
    pool.execute = async () => {
      invalidQueryCalled = true;
      return [[], null];
    };
    const invalid = response();
    await controller.getPayments({ query: { status: "unknown" } }, invalid);
    assert.equal(invalid.statusCode, 400);
    assert.equal(invalidQueryCalled, false);
    pool.execute = executeBeforeInvalidRequest;

    pool.execute = async (sql) => {
      captured = { sql, params: [] };
      return [[{
        total_users: 10,
        paid_users: 4,
        free_users: 6,
        revenue: 1200,
        revenue_transactions: 3,
        pending_payments: 2,
        failed_payments: 1,
        reports: 0
      }], null];
    };
    const stats = response();
    await controller.getStats({ query: { period: "all" } }, stats);
    assert.match(captured.sql, /lower\(status\) = 'pending'/);
    assert.match(captured.sql, /lower\(status\) = 'failed'/);
    assert.equal(stats.body.pending_payments, 2);
    assert.equal(stats.body.failed_payments, 1);

    const originalCreateManualPayment = subscriptionRepository.createAdminManualPayment;
    let manualPaymentArgs;
    subscriptionRepository.createAdminManualPayment = async (args) => {
      manualPaymentArgs = args;
      return { payment: { id: 33, amount: 499, status: "success" }, plan_name: "Gold" };
    };
    const manualPayment = response();
    await controller.addManualPayment({
      body: { user_id: 8, plan_id: 2, confirm_payment_received: true },
      admin: { phone: "+91 98765 43210" }
    }, manualPayment);
    assert.equal(manualPayment.statusCode, 201);
    assert.equal(manualPayment.body.payment.amount, 499);
    assert.equal(manualPaymentArgs.userId, 8);
    assert.equal(manualPaymentArgs.planId, 2);
    assert.equal(manualPaymentArgs.transactionReference, "ADMIN-3210");
    assert.match(manualPaymentArgs.gatewayOrderId, /^ADMIN-\d+-[a-f0-9]{16}$/);

    let manualPaymentCalled = false;
    subscriptionRepository.createAdminManualPayment = async () => {
      manualPaymentCalled = true;
      return {};
    };
    const unconfirmed = response();
    await controller.addManualPayment({
      body: { user_id: 8, plan_id: 2, confirm_payment_received: false },
      admin: { phone: "9876543210" }
    }, unconfirmed);
    assert.equal(unconfirmed.statusCode, 400);
    assert.equal(manualPaymentCalled, false);

    subscriptionRepository.createAdminManualPayment = async () => ({ error: "plan_not_paid" });
    const freePlan = response();
    await controller.addManualPayment({
      body: { user_id: 8, plan_id: 1, confirm_payment_received: true },
      admin: { phone: "9876543210" }
    }, freePlan);
    assert.equal(freePlan.statusCode, 400);
    subscriptionRepository.createAdminManualPayment = originalCreateManualPayment;

    const originalConnect = pool.connect;
    const statements = [];
    let failOnSubscriptionUpdate = false;
    let planPrice = 499;
    let hasActiveSubscription = true;
    pool.connect = async () => ({
      async query(sql, params = []) {
        const normalizedSql = sql.trim().replace(/\s+/g, " ");
        statements.push({ sql: normalizedSql, params });
        if (normalizedSql === "SELECT id FROM users WHERE id = $1 AND is_active = true FOR UPDATE") {
          return { rows: [{ id: 8 }] };
        }
        if (normalizedSql.startsWith("SELECT id, name, price, validity_days, profile_views")) {
          return { rows: [{ id: 2, name: "Gold", price: planPrice.toFixed(2), validity_days: 30, profile_views: 10 }] };
        }
        if (normalizedSql.startsWith("INSERT INTO subscription_payments")) {
          return { rows: [{
            id: 44,
            user_id: 8,
            plan_id: 2,
            amount: "499.00",
            gateway_order_id: "ADMIN-test",
            gateway_transaction_id: "ADMIN-3210",
            payment_method: "online",
            status: "success",
            created_at: new Date().toISOString()
          }] };
        }
        if (normalizedSql.startsWith("SELECT * FROM user_subscriptions")) {
          return {
            rows: hasActiveSubscription
              ? [{ id: 7, end_date: "2099-12-31", remaining_interests: 5 }]
              : []
          };
        }
        if (normalizedSql.startsWith("UPDATE user_subscriptions")) {
          if (failOnSubscriptionUpdate) throw new Error("subscription update failed");
          return { rows: [] };
        }
        if (normalizedSql.startsWith("INSERT INTO user_subscriptions")) {
          return { rows: [{ id: 12 }] };
        }
        return { rows: [] };
      },
      release() {}
    });

    try {
      const manualResult = await subscriptionRepository.createAdminManualPayment({
        userId: 8,
        planId: 2,
        gatewayOrderId: "ADMIN-test",
        transactionReference: "ADMIN-3210"
      });
      assert.equal(manualResult.payment.status, "success");
      assert.equal(manualResult.payment.payment_method, "online");
      assert.equal(manualResult.payment.amount, "499.00");
      const insert = statements.find((entry) => entry.sql.startsWith("INSERT INTO subscription_payments"));
      assert.deepEqual(insert.params, [8, 2, "499.00", "ADMIN-test", "ADMIN-3210"]);
      assert.match(insert.sql, /VALUES \(\$1, \$2, \$3, \$4, \$5, 'online', 'success'\)/);
      const update = statements.find((entry) => entry.sql.startsWith("UPDATE user_subscriptions"));
      assert.equal(update.params[1], 15);
      assert.ok(statements.some((entry) => entry.sql === "COMMIT"));

      statements.length = 0;
      hasActiveSubscription = false;
      const newSubscriptionResult = await subscriptionRepository.createAdminManualPayment({
        userId: 8,
        planId: 2,
        gatewayOrderId: "ADMIN-new-subscription",
        transactionReference: "ADMIN-3210"
      });
      assert.equal(newSubscriptionResult.subscription.id, 12);
      assert.equal(newSubscriptionResult.subscription.remaining_interests, 10);
      const subscriptionInsert = statements.find((entry) => entry.sql.startsWith("INSERT INTO user_subscriptions"));
      assert.equal(subscriptionInsert.params[0], 8);
      assert.equal(subscriptionInsert.params[1], 2);
      assert.equal(subscriptionInsert.params[4], 10);
      assert.equal(Date.parse(`${subscriptionInsert.params[3]}T00:00:00Z`) - Date.parse(`${subscriptionInsert.params[2]}T00:00:00Z`), 30 * 24 * 60 * 60 * 1000);
      hasActiveSubscription = true;

      statements.length = 0;
      planPrice = 0;
      const rejectedFreePlan = await subscriptionRepository.createAdminManualPayment({
        userId: 8,
        planId: 1,
        gatewayOrderId: "ADMIN-free",
        transactionReference: "ADMIN-3210"
      });
      assert.equal(rejectedFreePlan.error, "plan_not_paid");
      assert.ok(statements.some((entry) => entry.sql === "ROLLBACK"));
      assert.equal(statements.some((entry) => entry.sql.startsWith("INSERT INTO subscription_payments")), false);

      statements.length = 0;
      planPrice = 499;
      failOnSubscriptionUpdate = true;
      await assert.rejects(
        subscriptionRepository.createAdminManualPayment({
          userId: 8,
          planId: 2,
          gatewayOrderId: "ADMIN-failing",
          transactionReference: "ADMIN-3210"
        }),
        /subscription update failed/
      );
      assert.ok(statements.some((entry) => entry.sql === "ROLLBACK"));
      assert.equal(statements.some((entry) => entry.sql === "COMMIT"), false);
    } finally {
      pool.connect = originalConnect;
    }

    subscriptionRepository.createAdminManualPayment = originalCreateManualPayment;
    console.log("Admin payment listing and manual payment tests passed");
  } finally {
    pool.execute = originalExecute;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
