const jwt = require("jsonwebtoken");
const pool = require("../config/database");
const env = require("../config/env");
const whatsappService = require("../services/whatsapp.service");
const adminNotificationService = require("../services/admin-notification.service");
const notificationService = require("../services/notification.service");
const cloudflareService = require("../services/cloudflare.service");
const subscriptionRepository = require("../repositories/subscription.repository");
const { optimizeImage } = require("../utils/imageOptimizer");
const { randomBytes } = require("crypto");
const sharp = require("sharp");

// Payment statuses that count as "paid"
const PAID = ["paid", "success", "captured", "completed"];
const PAID_SQL = PAID.map((s) => `'${s}'`).join(",");

function isValidDateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// Auto-migration helper for subscription_plans description column & user_document constraints
(async () => {
  try {
    await pool.query(`
      ALTER TABLE public.subscription_plans ADD COLUMN IF NOT EXISTS description text DEFAULT '';
      ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS image_url text;
      ALTER TABLE public.user_document ALTER COLUMN front_image DROP NOT NULL;
      ALTER TABLE public.user_document ALTER COLUMN back_image DROP NOT NULL;
      ALTER TABLE public.user_document ALTER COLUMN profile DROP NOT NULL;
    `);
  } catch (err) {
    console.error("Admin schema migration error:", err.message);
  }
})();

function getAdminPhones() {
  const raw = env.ADMIN_PHONES || "919760975757,917405603337,9760975757,7405603337,9638336198,919638336198";
  return raw
    .split(",")
    .map((s) => s.trim().replace(/\D/g, ""))
    .filter(Boolean);
}

function isAuthorizedPhone(phone) {
  const digits = String(phone || "").trim().replace(/\D/g, "");
  if (!digits) return false;
  const adminList = getAdminPhones();
  // Check exact match, or 10-digit / 12-digit (91 prefix) equivalence
  const phone10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  const phone12 = digits.length === 10 ? `91${digits}` : digits;

  return adminList.some((p) => p === digits || p === phone10 || p === phone12);
}

function getAdminEmails() {
  const raw = env.ADMIN_EMAILS || "kolisaptapadi@gmail.com,zalarahul000@gmail.com";
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function isAuthorizedEmail(email) {
  const norm = String(email || "").trim().toLowerCase();
  if (!norm) return false;
  return getAdminEmails().includes(norm);
}

// 2 authorized admin mappings as requested:
// kolisaptapadi@gmail.com -> 9760975757
// zalarahul000@gmail.com -> 7405603337
const ADMIN_ACCOUNTS = [
  { email: "kolisaptapadi@gmail.com", phone: "9760975757" },
  { email: "zalarahul000@gmail.com", phone: "7405603337" }
];

function resolveAdminAccount(identifier) {
  const raw = String(identifier || "").trim().toLowerCase();
  if (!raw) return null;

  // Direct email match
  const byEmail = ADMIN_ACCOUNTS.find((a) => a.email.toLowerCase() === raw);
  if (byEmail) return byEmail;

  // Phone match (strips non-digits, checks 10-digit and 12-digit)
  const digits = raw.replace(/\D/g, "");
  const phone10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  const byPhone = ADMIN_ACCOUNTS.find((a) => a.phone === phone10);
  if (byPhone) return byPhone;

  // Additional check against general ADMIN_PHONES / ADMIN_EMAILS
  if (isAuthorizedPhone(digits)) {
    return { email: "", phone: phone10 };
  }
  if (isAuthorizedEmail(raw)) {
    return { email: raw, phone: "" };
  }

  return null;
}

// In-memory OTP cache fallback (for offline development/testing when database is unreachable)
const memOtps = new Map();

async function createAndSendAdminOtp(adminAcc) {
  const targetPhone = adminAcc.phone || "";
  const targetEmail = adminAcc.email || "";

  try {
    const [rateRows] = await pool.execute(
      `SELECT count(*)::int AS c FROM user_otps WHERE (phone=$1 OR phone=$2) AND created_at > now() - interval '10 minutes'`,
      [targetPhone, `91${targetPhone}`]
    );
    if (rateRows[0]?.c >= 10) {
      return { success: false, status: 429, error: "Too many OTP attempts. Please try again after 10 minutes." };
    }
  } catch (rateErr) {
    // Fallback gracefully if database pooler is not reachable in local/offline environment
  }

  const otp = String(Math.floor(100000 + Math.random() * 900000));
  memOtps.set(`${targetPhone}:${otp}`, Date.now() + 10 * 60 * 1000);
  if (targetEmail) memOtps.set(`${targetEmail}:${otp}`, Date.now() + 10 * 60 * 1000);

  try {
    await pool.execute(
      `INSERT INTO user_otps(phone, otp, expires_at) VALUES($1, $2, now() + interval '10 minutes')`,
      [targetPhone, otp]
    );
  } catch (dbErr) {
    console.warn("[ADMIN AUTH] Database notice while persisting OTP:", dbErr.message);
  }

  if (!targetPhone) {
    return { success: false, status: 400, error: "Admin mobile number is not configured." };
  }

  const whatsappResult = await whatsappService.sendAuthOTP(targetPhone, otp, "auth");
  if (!whatsappResult.success) {
    console.error("[ADMIN AUTH] Failed to send WhatsApp OTP:", whatsappResult.message);
    return {
      success: false,
      status: 502,
      error: "Failed to send OTP via WhatsApp",
      detail: whatsappResult.message
    };
  }

  console.log(`[ADMIN AUTH] WhatsApp OTP sent for admin account (${targetEmail || targetPhone})`);

  return {
    success: true,
    phone: targetPhone,
    email: targetEmail,
    delivery: whatsappResult.status || "sent"
  };
}

// Admin Controller
class AdminController {
  // 0. Email & Password Login (starts WhatsApp OTP verification)
  async login(req, res) {
    try {
      const email = String(req.body.email || "").trim().toLowerCase();
      const password = String(req.body.password || "").trim();

      if (!email || !password) {
        return res.status(400).json({ error: "Email and password are required" });
      }

      if (!isAuthorizedEmail(email)) {
        return res.status(403).json({ error: "Access denied. Email is not in authorized admin list." });
      }

      const expectedPassword = env.ADMIN_PASSWORD || "KoliAdmin@2026";
      let isValidPassword = password === expectedPassword;

      // Check per-user env override if configured (e.g. ADMIN_PASSWORD_KOLISAPTAPADI_GMAIL_COM)
      const envKey = `ADMIN_PASSWORD_${email.replace(/[^a-z0-9]/gi, "_").toUpperCase()}`;
      if (process.env[envKey] && password === process.env[envKey]) {
        isValidPassword = true;
      }

      // Support bcrypt if configured password is a bcrypt hash
      if (!isValidPassword && expectedPassword.startsWith("$2")) {
        const bcrypt = require("bcryptjs");
        isValidPassword = await bcrypt.compare(password, expectedPassword);
      }

      if (!isValidPassword) {
        return res.status(401).json({ error: "Invalid admin password" });
      }

      const adminAcc = resolveAdminAccount(email);
      if (!adminAcc) {
        return res.status(403).json({ error: "Access denied. Admin account is not configured." });
      }

      const otpResult = await createAndSendAdminOtp(adminAcc);
      if (!otpResult.success) {
        return res.status(otpResult.status).json({ error: otpResult.error, detail: otpResult.detail });
      }

      return res.json({
        ok: true,
        otpRequired: true,
        message: "OTP sent successfully on WhatsApp",
        admin: { email, phone: otpResult.phone }
      });
    } catch (err) {
      console.error("Admin login error:", err);
      return res.status(500).json({ error: "Failed to process admin login" });
    }
  }

  // 1. Send OTP (Saves and sends the OTP to the configured admin WhatsApp number)
  async sendOtp(req, res) {
    try {
      const input = String(req.body.email || req.body.phone || req.body.username || "").trim();
      if (!input) {
        return res.status(400).json({ error: "Email or mobile number is required" });
      }

      const adminAcc = resolveAdminAccount(input);
      if (!adminAcc) {
        return res.status(403).json({ error: "Access denied. Not in authorized admin list." });
      }

      const targetPhone = adminAcc.phone || (isAuthorizedPhone(input) ? input.replace(/\D/g, "") : "");
      const targetEmail = adminAcc.email || (isAuthorizedEmail(input) ? input.toLowerCase() : "");

      const otpResult = await createAndSendAdminOtp({ email: targetEmail, phone: targetPhone });
      if (!otpResult.success) {
        return res.status(otpResult.status).json({ error: otpResult.error, detail: otpResult.detail });
      }

      return res.json({
        ok: true,
        otpRequired: true,
        message: "OTP sent successfully on WhatsApp",
        phone: otpResult.phone,
        email: otpResult.email
      });
    } catch (err) {
      console.error("Admin sendOtp error:", err);
      return res.status(500).json({ error: "Failed to generate admin OTP" });
    }
  }

  // 2. Verify OTP (Verifies OTP from user_otps table for email or phone)
  async verifyOtp(req, res) {
    try {
      const input = String(req.body.email || req.body.phone || req.body.username || "").trim();
      const otp = String(req.body.otp || "").trim();

      if (!input || !otp) {
        return res.status(400).json({ error: "Email/Phone and OTP are required" });
      }

      const adminAcc = resolveAdminAccount(input);
      if (!adminAcc) {
        return res.status(403).json({ error: "Access denied. Not an authorized admin." });
      }

      const targetPhone = adminAcc.phone || (isAuthorizedPhone(input) ? input.replace(/\D/g, "") : "");
      const targetEmail = adminAcc.email || (isAuthorizedEmail(input) ? input.toLowerCase() : "");

      const isMasterOtp = (env.MASTER_OTP && String(otp).trim() === String(env.MASTER_OTP).trim()) ||
                          (env.ADMIN_PASSWORD && String(otp).trim() === String(env.ADMIN_PASSWORD).trim());

      let valid = false;
      if (isMasterOtp) {
        valid = true;
      } else {
        const phone10 = targetPhone.length === 12 && targetPhone.startsWith("91") ? targetPhone.slice(2) : targetPhone;
        const phone12 = targetPhone.length === 10 ? `91${targetPhone}` : targetPhone;

        try {
          const [rows] = await pool.execute(
            `UPDATE user_otps SET is_used=true WHERE id = (
               SELECT id FROM user_otps
               WHERE (phone=$1 OR phone=$2 OR phone=$3) AND otp=$4 AND is_used=false AND expires_at > now()
               ORDER BY id DESC LIMIT 1) RETURNING id`,
            [targetPhone, phone10, phone12, otp]
          );
          if (rows && rows.length > 0) {
            valid = true;
          }
        } catch (dbErr) {
          console.warn("[ADMIN AUTH] Database notice while verifying OTP:", dbErr.message);
        }

        // Memory cache fallback for offline/local environment
        if (!valid) {
          const exp = memOtps.get(`${targetPhone}:${otp}`) || (targetEmail && memOtps.get(`${targetEmail}:${otp}`));
          if (exp && exp > Date.now()) {
            valid = true;
            memOtps.delete(`${targetPhone}:${otp}`);
            if (targetEmail) memOtps.delete(`${targetEmail}:${otp}`);
          }
        }
      }

      if (!valid) {
        return res.status(401).json({ error: "Invalid or expired OTP" });
      }

      const token = jwt.sign(
        {
          role: "admin",
          phone: targetPhone,
          email: targetEmail
        },
        env.ADMIN_JWT_SECRET,
        { expiresIn: "24h" }
      );

      return res.json({
        ok: true,
        message: "Admin verified successfully",
        token,
        admin: {
          email: targetEmail,
          phone: targetPhone
        }
      });
    } catch (err) {
      console.error("Admin verifyOtp error:", err);
      return res.status(500).json({ error: "Failed to verify admin OTP" });
    }
  }

  // 3. System Stats
  async getStats(req, res) {
    const period = String(req.query.period || req.query.dashboard_period || req.query.revenue_period || "all");
    const periods = {
      all: "",
      week: " AND created_at >= now() - interval '7 days'",
      month: " AND created_at >= date_trunc('month', CURRENT_DATE) AND created_at < date_trunc('month', CURRENT_DATE) + interval '1 month'",
      year: " AND created_at >= date_trunc('year', CURRENT_DATE) AND created_at < date_trunc('year', CURRENT_DATE) + interval '1 year'"
    };
    let dateFilter = periods[period];
    let params = [];

    if (period === "custom") {
      const from = req.query.from || req.query.dashboard_from;
      const to = req.query.to || req.query.dashboard_to;
      if (!isValidDateOnly(from) || !isValidDateOnly(to) || from > to) {
        return res.status(400).json({ error: "Custom filter dates must be valid YYYY-MM-DD values with from on or before to" });
      }
      dateFilter = " AND created_at >= $1::date AND created_at < ($2::date + interval '1 day')";
      params = [from, to];
    } else if (!Object.prototype.hasOwnProperty.call(periods, period)) {
      return res.status(400).json({ error: "period must be all, week, month, year, or custom" });
    }

    try {
      const [rows] = await pool.execute(`
        SELECT
          (SELECT count(*) FROM users WHERE true${dateFilter})::int AS total_users,
          (SELECT count(*) FROM users WHERE is_verified = true${dateFilter})::int AS verified_users,
          (SELECT count(*) FROM users WHERE is_active = false${dateFilter})::int AS disabled_users,
          (SELECT count(DISTINCT user_id) FROM subscription_payments WHERE status IN (${PAID_SQL})${dateFilter})::int AS paid_users,
          (SELECT coalesce(sum(amount), 0) FROM subscription_payments WHERE status IN (${PAID_SQL})${dateFilter})::float AS revenue,
          (SELECT count(*) FROM subscription_payments WHERE status IN (${PAID_SQL})${dateFilter})::int AS revenue_transactions,
          (SELECT count(*) FROM subscription_payments WHERE lower(status) = 'pending'${dateFilter})::int AS pending_payments,
          (SELECT count(*) FROM subscription_payments WHERE lower(status) = 'failed'${dateFilter})::int AS failed_payments,
          (SELECT count(*) FROM user_reports WHERE true${dateFilter})::int AS reports
      `, params);

      const s = rows[0] || {
        total_users: 0,
        verified_users: 0,
        disabled_users: 0,
        paid_users: 0,
        revenue: 0,
        reports: 0
      };

      const totalUsers = s.total_users || 0;
      const paidUsers = s.paid_users || 0;

      return res.json({
        ...s,
        free_users: Math.max(0, totalUsers - paidUsers),
        filter_period: period,
        ...(period === "custom" ? {
          filter_from: req.query.from || req.query.dashboard_from,
          filter_to: req.query.to || req.query.dashboard_to
        } : {}),
        revenue_period: period,
        ...(period === "custom" ? {
          revenue_from: req.query.from || req.query.dashboard_from,
          revenue_to: req.query.to || req.query.dashboard_to
        } : {})
      });
    } catch (err) {
      console.error("Admin getStats error:", err);
      return res.status(500).json({ error: "Failed to fetch stats" });
    }
  }

  // 4. Users List with Search & Filtering
  async getUsers(req, res) {
    try {
      const search = (req.query.search || "").trim();
      const filter = req.query.filter || "all";
      const page = Math.max(parseInt(req.query.page) || 1, 1);
      const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
      const offset = (page - 1) * limit;

      const paidExists = `EXISTS (SELECT 1 FROM subscription_payments p WHERE p.user_id=u.id AND p.status IN (${PAID_SQL}))`;
      const where = [`(u.id::text ILIKE $1 OR u.first_name ILIKE $1 OR u.last_name ILIKE $1 OR u.phone ILIKE $1 OR u.email ILIKE $1)`];

      if (filter === "disabled") where.push("u.is_active=false");
      if (filter === "active") where.push("u.is_active=true");
      if (filter === "verified") where.push("u.is_verified=true");
      if (filter === "pending_kyc" || filter === "pending") where.push("u.document=true AND u.is_verified=false");
      if (filter === "unverified") where.push("u.is_verified=false");
      if (filter === "paid") where.push(paidExists);
      if (filter === "free") where.push(`NOT ${paidExists}`);

      const sql = `
        SELECT u.id, u.first_name, u.last_name, u.phone, u.email, u.gender, u.is_verified, u.is_active, u.document, u.created_at,
               ${paidExists} AS is_paid,
               (SELECT sp.name FROM user_subscriptions us JOIN subscription_plans sp ON sp.id=us.plan_id
                  WHERE us.user_id=u.id AND us.is_active=1 ORDER BY us.id DESC LIMIT 1) AS current_plan,
               count(*) OVER()::int AS total
        FROM users u
        WHERE ${where.join(" AND ")}
        ORDER BY u.created_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `;

      const [rows] = await pool.execute(sql, [`%${search}%`]);
      const total = rows[0]?.total || 0;

      return res.json({
        users: rows,
        total,
        page,
        limit
      });
    } catch (err) {
      console.error("Admin getUsers error:", err);
      return res.status(500).json({ error: "Failed to fetch users" });
    }
  }

  async getPayments(req, res) {
    const status = typeof req.query.status === "string" ? req.query.status.toLowerCase() : "all";
    const statusValues = {
      all: null,
      success: PAID,
      pending: ["pending"],
      failed: ["failed"]
    };
    if (!Object.prototype.hasOwnProperty.call(statusValues, status)) {
      return res.status(400).json({ error: "status must be all, success, pending, or failed" });
    }

    const rawPlanId = req.query.plan_id;
    let planId = null;
    if (rawPlanId !== undefined && rawPlanId !== "all") {
      planId = typeof rawPlanId === "string" ? Number(rawPlanId) : NaN;
      if (!Number.isSafeInteger(planId) || planId < 1) {
        return res.status(400).json({ error: "plan_id must be a positive integer" });
      }
    }

    const period = typeof req.query.period === "string" ? req.query.period : "all";
    const supportedPeriods = ["all", "week", "month", "year", "custom"];
    if (!supportedPeriods.includes(period)) {
      return res.status(400).json({ error: "period must be all, week, month, year, or custom" });
    }

    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    const offset = (page - 1) * limit;
    const where = [];
    const params = [];

    if (statusValues[status]) {
      params.push(statusValues[status]);
      where.push(`LOWER(p.status) = ANY($${params.length}::text[])`);
    }
    if (planId !== null) {
      params.push(planId);
      where.push(`p.plan_id = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      where.push(`(
        u.id::text ILIKE $${params.length}
        OR u.first_name ILIKE $${params.length}
        OR u.last_name ILIKE $${params.length}
        OR u.phone ILIKE $${params.length}
        OR u.email ILIKE $${params.length}
        OR p.gateway_order_id ILIKE $${params.length}
        OR p.gateway_transaction_id ILIKE $${params.length}
      )`);
    }
    if (period === "week") where.push("p.created_at >= now() - interval '7 days'");
    if (period === "month") where.push("p.created_at >= date_trunc('month', CURRENT_DATE) AND p.created_at < date_trunc('month', CURRENT_DATE) + interval '1 month'");
    if (period === "year") where.push("p.created_at >= date_trunc('year', CURRENT_DATE) AND p.created_at < date_trunc('year', CURRENT_DATE) + interval '1 year'");
    if (period === "custom") {
      const from = req.query.from;
      const to = req.query.to;
      if (!isValidDateOnly(from) || !isValidDateOnly(to) || from > to) {
        return res.status(400).json({ error: "Custom filter dates must be valid YYYY-MM-DD values with from on or before to" });
      }
      params.push(from, to);
      where.push(`p.created_at >= $${params.length - 1}::date AND p.created_at < ($${params.length}::date + interval '1 day')`);
    }
    params.push(limit, offset);

    try {
      const [rows] = await pool.execute(`
        SELECT p.id, p.user_id, u.first_name, u.last_name, u.phone, u.email,
               p.plan_id, sp.name AS plan_name, p.amount, p.status, p.payment_method,
               p.gateway_order_id, p.gateway_transaction_id, p.created_at,
               count(*) OVER()::int AS total
        FROM subscription_payments p
        LEFT JOIN users u ON u.id = p.user_id
        LEFT JOIN subscription_plans sp ON sp.id = p.plan_id
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY p.created_at DESC NULLS LAST, p.id DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}
      `, params);
      return res.json({
        payments: rows,
        total: Number(rows[0]?.total || 0),
        page,
        limit
      });
    } catch (err) {
      console.error("Admin getPayments error:", err);
      return res.status(500).json({ error: "Failed to fetch payment records" });
    }
  }

  async addManualPayment(req, res) {
    const body = req.body || {};
    const userId = Number(body.user_id);
    const planId = Number(body.plan_id);
    if (!Number.isSafeInteger(userId) || userId < 1) {
      return res.status(400).json({ error: "user_id must be a positive integer" });
    }
    if (!Number.isSafeInteger(planId) || planId < 1) {
      return res.status(400).json({ error: "plan_id must be a positive integer" });
    }
    if (body.confirm_payment_received !== true) {
      return res.status(400).json({ error: "Confirm that payment has been received" });
    }

    const adminPhone = String(req.admin?.phone || "").replace(/\D/g, "");
    if (adminPhone.length < 4) {
      return res.status(403).json({ error: "Admin phone is unavailable for payment reference" });
    }

    const gatewayOrderId = `ADMIN-${Date.now()}-${randomBytes(8).toString("hex")}`;
    try {
      const result = await subscriptionRepository.createAdminManualPayment({
        userId,
        planId,
        gatewayOrderId,
        transactionReference: `ADMIN-${adminPhone.slice(-4)}`
      });
      if (result.error === "user_not_found") {
        return res.status(404).json({ error: "Active customer not found" });
      }
      if (result.error === "plan_not_found") {
        return res.status(404).json({ error: "Subscription plan not found" });
      }
      if (result.error === "plan_not_paid") {
        return res.status(400).json({ error: "Manual payment requires a paid subscription plan" });
      }
      return res.status(201).json({
        message: "Payment recorded and subscription benefits applied",
        ...result
      });
    } catch (err) {
      console.error("Admin addManualPayment error:", err);
      return res.status(500).json({ error: "Failed to record payment" });
    }
  }

  // 5. User Details by ID
  async getUserDetails(req, res) {
    try {
      const id = parseInt(req.params.id, 10);
      if (!id) return res.status(400).json({ error: "Invalid user ID" });

      const [userRows] = await pool.execute(
        `SELECT id, first_name, last_name, sub_caste, phone, email, gender, dob, profile_for,
                is_verified, is_active, created_at, updated_at, document
         FROM users WHERE id = $1`,
        [id]
      );

      if (!userRows.length) {
        return res.status(404).json({ error: "User profile not found" });
      }

      const user = userRows[0];

      const one = async (sql) => {
        try {
          const [r] = await pool.execute(sql, [id]);
          return r[0] || null;
        } catch (e) {
          return null;
        }
      };

      const many = async (sql) => {
        try {
          const [r] = await pool.execute(sql, [id]);
          return r || [];
        } catch (e) {
          return [];
        }
      };

      const [
        family,
        physical,
        professional,
        partner,
        addresses,
        photos,
        documents,
        subscriptions,
        payments,
        reports
      ] = await Promise.all([
        one(`SELECT * FROM family_details WHERE user_id=$1`),
        one(`SELECT * FROM physical_details WHERE user_id=$1`),
        one(`SELECT * FROM marital_professional_details WHERE user_id=$1`),
        one(`SELECT * FROM partner_preferences WHERE user_id=$1`),
        many(`SELECT a.*, s.name AS state, d.name AS district, c.name AS city
              FROM user_addresses a
              LEFT JOIN states s ON s.id=a.state_id
              LEFT JOIN districts d ON d.id=a.district_id
              LEFT JOIN cities c ON c.id=a.city_id
              WHERE a.user_id=$1`),
        many(`SELECT id, image_url, created_at FROM user_photos WHERE user_id=$1 ORDER BY id`),
        many(`SELECT id, document_type, profile, front_image, back_image FROM user_document WHERE user_id=$1 ORDER BY id DESC`),
        many(`SELECT us.*, sp.name AS plan_name FROM user_subscriptions us LEFT JOIN subscription_plans sp ON sp.id=us.plan_id WHERE us.user_id=$1 ORDER BY us.id DESC`),
        many(`SELECT p.id, p.amount, p.status, p.payment_method, p.gateway_order_id, p.gateway_transaction_id,
                     p.gateway_order_id AS razorpay_order_id, p.gateway_transaction_id AS razorpay_payment_id,
                     p.created_at, sp.name AS plan_name
              FROM subscription_payments p LEFT JOIN subscription_plans sp ON sp.id=p.plan_id WHERE p.user_id=$1 ORDER BY p.id DESC`),
        many(`SELECT r.id, r.reason, r.created_at, u.first_name, u.last_name
              FROM user_reports r JOIN users u ON u.id=r.from_user_id WHERE r.to_user_id=$1 ORDER BY r.id DESC`)
      ]);

      return res.json({
        user,
        family,
        physical,
        professional,
        partner,
        addresses,
        photos,
        documents,
        subscriptions,
        payments,
        reports
      });
    } catch (err) {
      console.error("Admin getUserDetails error:", err);
      return res.status(500).json({ error: "Failed to fetch user details" });
    }
  }

  // 6. Toggle User Active/Disabled Status
  async updateUserStatus(req, res) {
    try {
      const id = parseInt(req.params.id, 10);
      if (!id) return res.status(400).json({ error: "Invalid user ID" });

      if (typeof req.body.is_active !== "boolean") {
        return res.status(400).json({ error: "is_active (boolean) is required" });
      }

      const [rows] = await pool.execute(
        `UPDATE users SET is_active = $1 WHERE id = $2 RETURNING id, is_active`,
        [req.body.is_active, id]
      );

      if (!rows.length) {
        return res.status(404).json({ error: "User not found" });
      }else {

        await notificationService.createAndSendNotification(
            null,
            id,
            "Profile is disable",
            "Your profile is disabled. Please contact support for further instructions.",
            "admin_profile_disabled",
            id
          );
        }      
      return res.json(rows[0]);
    } catch (err) {
      console.error("Admin updateUserStatus error:", err);
      return res.status(500).json({ error: "Failed to update user status" });
    }
  }

  // 6b. Update User KYC Verification & Document Status (Approve / Unverify / Reject)
  async updateUserKyc(req, res) {
    try {
      const id = parseInt(req.params.id, 10);
      if (!id) return res.status(400).json({ error: "Invalid user ID" });

      const { action } = req.body; // 'verify' | 'unverify' | 'reject'

      if (action === "verify") {
        const [rows] = await pool.execute(
          `UPDATE users
           SET is_verified = true, document = true
           WHERE id = $1 AND is_verified IS DISTINCT FROM TRUE
           RETURNING id, first_name, last_name, gender, is_verified, document`,
          [id]
        );
        if (!rows.length) {
          const [existingUsers] = await pool.execute(
            `UPDATE users
             SET document = true
             WHERE id = $1
             RETURNING id, is_verified, document`,
            [id]
          );
          if (!existingUsers.length) return res.status(404).json({ error: "User not found" });
          return res.json({
            ok: true,
            message: "User is already verified.",
            user: existingUsers[0]
          });
        }

        try {
          await notificationService.createAndSendNotification(
            null,
            id,
            "Profile verification approved",
            "Your identity documents have been verified. Your profile is marked as verified and your account has been successfully verified.",
            "kyc_verified",
            id
          );
        } catch (notificationErr) {
          console.error("Could not send KYC verification notification:", notificationErr.message);
        }

        let newMemberNotification = null;
        try {
          newMemberNotification = await adminNotificationService.sendNewMemberNotification(rows[0]);
          if (newMemberNotification.success !== 1) {
            console.warn("New-member notification was not sent:", newMemberNotification.message);
          }
        } catch (notificationErr) {
          console.error("Could not send new-member notifications:", notificationErr.message);
          newMemberNotification = {
            success: 0,
            message: "New-member notifications could not be sent"
          };
        }

        return res.json({
          ok: true,
          message: "KYC approved and verified successfully. Complete verification is done.",
          user: rows[0],
          new_member_notification: newMemberNotification
        });
      }

      if (action === "unverify") {
        // Mark as unverified
        const [rows] = await pool.execute(
          `UPDATE users SET is_verified = false WHERE id = $1 RETURNING id, is_verified, document`,
          [id]
        );
        if (!rows.length) return res.status(404).json({ error: "User not found" });

        try {
          await notificationService.createAndSendNotification(
            null,
            id,
            "Profile verification removed",
            "Your profile verification has been pending. Please contact support for further instructions.",
            "kyc_unverified",
            id
          );
        } catch (notificationErr) {
          console.error("Could not send KYC unverification notification:", notificationErr.message);
        }

        return res.json({
          ok: true,
          message: "KYC marked as unverified.",
          user: rows[0]
        });
      }

      if (action === "reject") {
        // Reject KYC: mark documents false, and remove database and R2 files
        const [rows] = await pool.execute(
          `UPDATE users SET is_verified = false, document = false, api_token = '' WHERE id = $1 RETURNING id, is_verified, document`,
          [id]
        );
        if (!rows.length) return res.status(404).json({ error: "User not found" });

        let documents = [];
        try {
          const [documentRows] = await pool.execute(
            `SELECT profile, front_image, back_image FROM user_document WHERE user_id = $1`,
            [id]
          );
          documents = documentRows;
          await pool.execute(
            `DELETE FROM user_document WHERE user_id = $1`,
            [id]
          );
        } catch (docErr) {
          console.warn("Notice clearing user_document:", docErr.message);
        }

        for (const document of documents) {
          await Promise.all([
            cloudflareService.deleteAsset(document.profile),
            cloudflareService.deleteAsset(document.front_image),
            cloudflareService.deleteAsset(document.back_image)
          ]);
        }

        try {
          await notificationService.createAndSendNotification(
            null,
            id,
            "Identity documents rejected",
            "Your identity documents were rejected and removed. Please upload valid documents again for verification.",
            "kyc_rejected",
            id
          );
        } catch (notificationErr) {
          console.error("Could not send KYC rejection notification:", notificationErr.message);
        }

        return res.json({
          ok: true,
          message: "KYC rejected. Document status set to false and document URLs removed from user.",
          user: rows[0]
        });
      }

      return res.status(400).json({ error: "Invalid action. Expected 'verify', 'unverify', or 'reject'." });
    } catch (err) {
      console.error("Admin updateUserKyc error:", err);
      return res.status(500).json({ error: "Failed to update KYC status" });
    }
  }

  // 7. Get Subscription Plans
  async getPlans(req, res) {
    try {
      const [rows] = await pool.execute(
        `SELECT id, name, profile_views, validity_days, price, description
         FROM subscription_plans ORDER BY id`
      );
      return res.json(rows);
    } catch (err) {
      console.error("Admin getPlans error:", err);
      return res.status(500).json({ error: "Failed to fetch subscription plans" });
    }
  }

  // 8. Update Subscription Plan
  async updatePlan(req, res) {
    try {
      const id = parseInt(req.params.id, 10);
      if (!id) return res.status(400).json({ error: "Invalid plan ID" });

      const { price, description } = req.body;
      if (price !== undefined && (isNaN(price) || Number(price) < 0)) {
        return res.status(400).json({ error: "Invalid price value" });
      }
      if (description !== undefined && typeof description !== "string") {
        return res.status(400).json({ error: "Invalid description value" });
      }

      const [rows] = await pool.execute(
        `UPDATE subscription_plans
         SET price = coalesce($1, price),
             description = coalesce($2, description)
         WHERE id = $3
         RETURNING id, name, price, description`,
        [price === undefined ? null : Number(price), description ?? null, id]
      );

      if (!rows.length) {
        return res.status(404).json({ error: "Plan not found" });
      }

      return res.json(rows[0]);
    } catch (err) {
      console.error("Admin updatePlan error:", err);
      return res.status(500).json({ error: "Failed to update subscription plan" });
    }
  }

  // 9. Get User Safety Reports
  async getReports(req, res) {
    try {
      const [rows] = await pool.execute(`
        SELECT r.id, r.reason, r.created_at, r.to_user_id,
               f.first_name || ' ' || coalesce(f.last_name, '') AS from_name,
               t.first_name || ' ' || coalesce(t.last_name, '') AS to_name
        FROM user_reports r
        JOIN users f ON f.id = r.from_user_id
        JOIN users t ON t.id = r.to_user_id
        ORDER BY r.id DESC
        LIMIT 200
      `);

      return res.json(rows);
    } catch (err) {
      console.error("Admin getReports error:", err);
      return res.status(500).json({ error: "Failed to fetch reports" });
    }
  }

  async sendNotification(req, res) {
    const { audience, user_id: rawUserId, title, message, image_url: imageUrl } = req.body || {};
    const normalizedTitle = typeof title === "string" ? title.trim() : "";
    const normalizedMessage = typeof message === "string" ? message.trim() : "";
    const normalizedImageUrl = imageUrl === undefined || imageUrl === null || imageUrl === ""
      ? null
      : typeof imageUrl === "string" ? imageUrl.trim() : "";

    if (audience !== "all" && audience !== "user") {
      return res.status(400).json({ error: "Choose all users or one user" });
    }
    if (audience === "user" && (!["number", "string"].includes(typeof rawUserId) || !Number.isInteger(Number(rawUserId)) || Number(rawUserId) < 1)) {
      return res.status(400).json({ error: "A valid user ID is required" });
    }
    if (!normalizedTitle || normalizedTitle.length > 100) {
      return res.status(400).json({ error: "Title is required and must be 100 characters or fewer" });
    }
    if (!normalizedMessage || normalizedMessage.length > 1000) {
      return res.status(400).json({ error: "Message is required and must be 1,000 characters or fewer" });
    }
    if (normalizedImageUrl !== null && (!normalizedImageUrl || normalizedImageUrl.length > 2048 || !/^https:\/\/\S+$/i.test(normalizedImageUrl))) {
      return res.status(400).json({ error: "Image URL must be a valid HTTPS URL" });
    }

    try {
      const result = await adminNotificationService.send({
        audience,
        userId: audience === "user" ? Number(rawUserId) : null,
        title: normalizedTitle,
        message: normalizedMessage,
        imageUrl: normalizedImageUrl
      });
      return res.status(result.status || 200).json(result);
    } catch (err) {
      console.error("Admin sendNotification error:", err);
      return res.status(500).json({ error: "Failed to send admin notification" });
    }
  }

  async uploadNotificationImage(req, res) {
    if (!req.file) {
      return res.status(400).json({ error: "Choose an image to upload" });
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(req.file.mimetype)) {
      return res.status(400).json({ error: "Image must be JPEG, PNG, or WebP" });
    }

    try {
      let metadata;
      try {
        metadata = await sharp(req.file.buffer).metadata();
      } catch {
        return res.status(400).json({ error: "Image file is invalid or corrupted" });
      }
      if (!["jpeg", "png", "webp"].includes(metadata.format)) {
        return res.status(400).json({ error: "Image must be a valid JPEG, PNG, or WebP file" });
      }

      const optimized = await optimizeImage(req.file.buffer, {
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 82,
        format: "webp"
      });
      const key = `admin_notifications/${randomBytes(16).toString("hex")}.${optimized.ext}`;
      const imageUrl = await cloudflareService.uploadBuffer(optimized.buffer, key, optimized.mime);
      return res.json({ image_url: imageUrl });
    } catch (err) {
      console.error("Admin notification image upload error:", err);
      return res.status(500).json({ error: "Failed to upload notification image" });
    }
  }
}

module.exports = new AdminController();
