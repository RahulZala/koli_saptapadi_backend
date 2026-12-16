require("dotenv").config();

const nodeEnvironment = String(process.env.NODE_ENV || "development").toLowerCase();
const isProductionEnvironment = ["prod", "production"].includes(nodeEnvironment);

const env = {
  // Application
  NODE_ENV: process.env.NODE_ENV || "development",
  PORT: parseInt(process.env.PORT || "3000", 10),

  // Supabase PostgreSQL Database Connection
  SUPABASE_DATABASE_URL: process.env.SUPABASE_DATABASE_URL || process.env.DATABASE_URL || "",
  DATABASE_URL: process.env.DATABASE_URL || process.env.SUPABASE_DATABASE_URL || "",
  SUPABASE_DB_HOST: process.env.SUPABASE_DB_HOST || process.env.DB_HOST || "localhost",
  SUPABASE_DB_PORT: parseInt(process.env.SUPABASE_DB_PORT || process.env.DB_PORT || "5432", 10),
  SUPABASE_DB_USER: process.env.SUPABASE_DB_USER || process.env.DB_USER || "postgres",
  SUPABASE_DB_PASSWORD: process.env.SUPABASE_DB_PASSWORD || process.env.DB_PASSWORD || "",
  SUPABASE_DB_NAME: process.env.SUPABASE_DB_NAME || process.env.DB_NAME || "postgres",
  DB_HOST: process.env.SUPABASE_DB_HOST || process.env.DB_HOST || "localhost",
  DB_PORT: parseInt(process.env.SUPABASE_DB_PORT || process.env.DB_PORT || "5432", 10),
  DB_USER: process.env.SUPABASE_DB_USER || process.env.DB_USER || "postgres",
  DB_PASSWORD: process.env.SUPABASE_DB_PASSWORD || process.env.DB_PASSWORD || "",
  DB_NAME: process.env.SUPABASE_DB_NAME || process.env.DB_NAME || "postgres",
  DB_CONNECTION_LIMIT: parseInt(process.env.DB_CONNECTION_LIMIT || "10", 10),

  // Authorization Secret
  JWT_SECRET: process.env.JWT_SECRET || "koli_saptapadi_express_jwt_secret_key_2026",
  ADMIN_JWT_SECRET: process.env.ADMIN_JWT_SECRET || "12159547ffe108e244c95ea10ffd3813279bb12fd83e9cf54076bcef7d8d88e1",
  ADMIN_PHONES: process.env.ADMIN_PHONES || "919760975757,917405603337,9760975757,7405603337,9638336198,919638336198",
  ADMIN_EMAILS: process.env.ADMIN_EMAILS || "kolisaptapadi@gmail.com,zalarahul000@gmail.com",
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || "KoliAdmin@2026",
  ADMIN_ORIGIN: process.env.ADMIN_ORIGIN || "*",

  // Cloudflare R2 Object Storage
  CLOUDFLARE_R2_IS_LIVE: parseInt(process.env.CLOUDFLARE_R2_IS_LIVE || "1", 10),
  CLOUDFLARE_R2_ACCOUNT_ID: process.env.CLOUDFLARE_R2_ACCOUNT_ID || "",
  CLOUDFLARE_R2_ACCESS_KEY_ID: process.env.CLOUDFLARE_R2_ACCESS_KEY_ID || "",
  CLOUDFLARE_R2_SECRET_ACCESS_KEY: process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY || "",
  CLOUDFLARE_R2_BUCKET_NAME: process.env.CLOUDFLARE_R2_BUCKET_NAME || "koli",
  CLOUDFLARE_R2_PUBLIC_URL: (process.env.CLOUDFLARE_R2_PUBLIC_URL || "").replace(/\/+$/, ""),

  // Security & Document Verification
  VERIFICATION_STRICT_MODE: parseInt(process.env.VERIFICATION_STRICT_MODE || "1", 10),
  FACE_SIMILARITY_THRESHOLD: parseInt(process.env.FACE_SIMILARITY_THRESHOLD || "70", 10),

  // Razorpay Payment Gateway
  RAZORPAY_MODE: (process.env.RAZORPAY_MODE || (isProductionEnvironment ? "production" : "test")).toLowerCase(),
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || "",
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || "",
  RAZORPAY_TEST_KEY_ID: process.env.RAZORPAY_TEST_KEY_ID || "",
  RAZORPAY_TEST_KEY_SECRET: process.env.RAZORPAY_TEST_KEY_SECRET || "",
  RAZORPAY_LIVE_KEY_ID: process.env.RAZORPAY_LIVE_KEY_ID || "",
  RAZORPAY_LIVE_KEY_SECRET: process.env.RAZORPAY_LIVE_KEY_SECRET || "",

  // PhonePe Payment Gateway
  PHONEPE_MODE: (process.env.PHONEPE_MODE || "sandbox").toLowerCase(),
  PHONEPE_SANDBOX_API_BASE_URL: process.env.PHONEPE_SANDBOX_API_BASE_URL || "https://api-preprod.phonepe.com/apis/pg-sandbox",
  PHONEPE_SANDBOX_AUTH_URL: process.env.PHONEPE_SANDBOX_AUTH_URL || "https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token",
  PHONEPE_SANDBOX_CLIENT_ID: process.env.PHONEPE_SANDBOX_CLIENT_ID || "",
  PHONEPE_SANDBOX_CLIENT_SECRET: process.env.PHONEPE_SANDBOX_CLIENT_SECRET || "",
  PHONEPE_SANDBOX_CLIENT_VERSION: process.env.PHONEPE_SANDBOX_CLIENT_VERSION || "",
  PHONEPE_SANDBOX_MERCHANT_ID: process.env.PHONEPE_SANDBOX_MERCHANT_ID || "",
  PHONEPE_PRODUCTION_API_BASE_URL: process.env.PHONEPE_PRODUCTION_API_BASE_URL || "https://api.phonepe.com/apis/pg",
  PHONEPE_PRODUCTION_AUTH_URL: process.env.PHONEPE_PRODUCTION_AUTH_URL || "https://api.phonepe.com/apis/identity-manager/v1/oauth/token",
  PHONEPE_PRODUCTION_CLIENT_ID: process.env.PHONEPE_PRODUCTION_CLIENT_ID || "",
  PHONEPE_PRODUCTION_CLIENT_SECRET: process.env.PHONEPE_PRODUCTION_CLIENT_SECRET || "",
  PHONEPE_PRODUCTION_CLIENT_VERSION: process.env.PHONEPE_PRODUCTION_CLIENT_VERSION || "",
  PHONEPE_PRODUCTION_MERCHANT_ID: process.env.PHONEPE_PRODUCTION_MERCHANT_ID || "",
  PHONEPE_DEV_REDIRECT_URL: process.env.PHONEPE_DEV_REDIRECT_URL || "",
  PHONEPE_PROD_REDIRECT_URL: process.env.PHONEPE_PROD_REDIRECT_URL || "",
  get PHONEPE_REDIRECT_URL() {
    return this.NODE_ENV === "production"
      ? this.PHONEPE_PROD_REDIRECT_URL
      : this.PHONEPE_DEV_REDIRECT_URL;
  },

  // Firebase Credentials
  FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID || "",
  FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL || "",
  FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY ? process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n') : "",
  FCM_TEST_DEVICE_TOKEN: process.env.FCM_TEST_DEVICE_TOKEN || "",
  CRON_SECRET: process.env.CRON_SECRET || "",

  // Meta Official WhatsApp API (Picdik Marketing)
  WHATSAPP_DEBUG: parseInt(process.env.WHATSAPP_DEBUG ?? "1", 10), // 0 = Live, 1 = Debug (suppress WP messages in local/debug)
  WHATSAPP_IS_LIVE: parseInt(process.env.WHATSAPP_IS_LIVE ?? (process.env.WHATSAPP_DEBUG === "1" ? "0" : "1"), 10),
  META_WHATSAPP_BASE_URL: (process.env.META_WHATSAPP_BASE_URL || "").replace(/\/+$/, ""),
  META_WHATSAPP_API_VERSION: process.env.META_WHATSAPP_API_VERSION || "v19.0",
  META_WHATSAPP_PHONE_ID: process.env.META_WHATSAPP_PHONE_ID || "",
  META_WHATSAPP_WABA_ID: process.env.META_WHATSAPP_WABA_ID || "",
  META_WHATSAPP_BUSINESS_ID: process.env.META_WHATSAPP_BUSINESS_ID || "",
  META_WHATSAPP_ACCESS_TOKEN: process.env.META_WHATSAPP_ACCESS_TOKEN || "",
  META_WHATSAPP_LANGUAGE_CODE: process.env.META_WHATSAPP_LANGUAGE_CODE || "en",

  // Legacy AiSensy WhatsApp Configuration (Commented/Fallback)
  AISENSY_API_KEY: process.env.AISENSY_API_KEY || process.env.AISENSY_PROJECT_API_PWD || "",
  AISENSY_PROJECT_API_PWD: process.env.AISENSY_PROJECT_API_PWD || process.env.AISENSY_API_KEY || "",
  AISENSY_OTP_TEMPLATE: process.env.AISENSY_OTP_TEMPLATE || process.env.AISENSY_CAMPAIGN_NAME || "OTP",
  AISENSY_CAMPAIGN_NAME: process.env.AISENSY_CAMPAIGN_NAME || process.env.AISENSY_OTP_TEMPLATE || "OTP",
  AISENSY_BASE_URL: process.env.AISENSY_BASE_URL || "https://backend.aisensy.com/campaign/t1/api/v2",

  // Master OTP
  MASTER_OTP: process.env.MASTER_OTP || "",

  // Timezone
  TIMEZONE: process.env.TIMEZONE || "Asia/Kolkata"
};

module.exports = env;