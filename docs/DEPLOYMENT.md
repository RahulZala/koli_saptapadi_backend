# Deployment & Configuration Guide

This guide covers local environment setup, MySQL database configuration, Cloudinary media storage setup, and Vercel serverless deployment.

---

## 1. Local Setup Instructions

1. **Prerequisites**:
   - Node.js (v18 or higher)
   - MySQL Server (v8.0+ recommended)

2. **Database Setup**:
   - Create database named `koli`:
     ```sql
     CREATE DATABASE koli CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
     ```
   - Import the dump file `koli_all.sql`:
     ```bash
     mysql -u root -p koli < koli_all.sql
     ```

3. **Configure Environment Variables**:
   - Copy `.env.example` to `.env`:
     ```bash
     cp .env.example .env
     ```
   - Update database credentials (`DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`).

4. **Install Dependencies & Run**:
   ```bash
   npm install
   npm run dev
   ```
   The API will be available at `http://localhost:3000`.

---

## 2. Cloudinary Setup

1. Create a free account at [Cloudinary](https://cloudinary.com).
2. Copy your `Cloud Name`, `API Key`, and `API Secret` from the dashboard.
3. Add them to your `.env` or Vercel Environment Variables:
   ```env
   CLOUDINARY_CLOUD_NAME=your_cloud_name
   CLOUDINARY_API_KEY=your_api_key
   CLOUDINARY_API_SECRET=your_api_secret
   ```

---

## 3. PhonePe Payment Setup

1. Enable PhonePe Payment Gateway access for your merchant account and obtain the sandbox and production API credentials.
2. Set `PHONEPE_MODE=sandbox` locally. Add these values to `.env`:
   ```env
   PHONEPE_MODE=sandbox
   NODE_ENV=development
   PHONEPE_DEV_REDIRECT_URL=https://your-public-dev-host/api/phonepe/redirect
   PHONEPE_SANDBOX_API_BASE_URL=https://api-preprod.phonepe.com/apis/pg-sandbox
   PHONEPE_SANDBOX_AUTH_URL=https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token
   PHONEPE_SANDBOX_CLIENT_ID=...
   PHONEPE_SANDBOX_CLIENT_SECRET=...
   PHONEPE_SANDBOX_CLIENT_VERSION=...
   PHONEPE_SANDBOX_MERCHANT_ID=...
   ```
3. Back up the database, then run `scripts/migrations/20261127_phonepe_payments.sql`, `scripts/migrations/20261127_user_otp_timezone.sql`, `scripts/migrations/20261128_database_timestamps_ist.sql`, and `scripts/migrations/20261128_remove_legacy_payment_columns.sql` against the production database. The first preserves payment history while renaming provider-specific columns. The second changes OTP expiry to `TIMESTAMPTZ` and invalidates outstanding OTPs because older API instances may have stored expiry times in local time. The third converts all remaining timezone-less timestamp columns in the current schema to `TIMESTAMPTZ`, interpreting existing values as UTC, and sets the migration role's default timezone to Asia/Kolkata. The fourth drops `payment_id` (the canonical transaction value remains in `gateway_transaction_id`) and `payment_gateway` (provider labels on historical rows will be lost). This preserves timestamp instants while displaying them in IST; reconnect database clients after migration. Run the migrations during a maintenance window because PostgreSQL alters the affected columns.
4. Configure production with `NODE_ENV=production`, `PHONEPE_MODE=production`, `PHONEPE_PROD_REDIRECT_URL`, and the production credentials. Never use production credentials in local development.
5. Keep the PhonePe client secret on the server. The authenticated `/api/calls/create_order` endpoint returns `sdk_order_id`, `order_token`, `merchant_id`, `flow_id`, and the SDK environment. The Android app passes `sdk_order_id` and `order_token` to PhonePe's `startCheckoutPage`. After the SDK callback, call `/api/calls/check_order_status` with the returned merchant `order_id`; the backend checks PhonePe's status and amount before activating a subscription.

The Android SDK code is not in this backend repository. On callback, the app must use the backend status API as the source of truth. If its result is `pending`, poll again after a delay; do not mark payment successful based only on the SDK callback.

---

## 4. Deploying to Vercel

1. Install Vercel CLI:
   ```bash
   npm i -g vercel
   ```
2. Deploy directly:
   ```bash
   vercel
   ```
3. Set the Environment Variables in Vercel Dashboard:
   - `DB_HOST` (Use remote MySQL provider like PlanetScale, Aiven, Railway, or AWS RDS)
   - `DB_USER`
   - `DB_PASSWORD`
   - `DB_NAME`
   - `CLOUDINARY_CLOUD_NAME`
   - `CLOUDINARY_API_KEY`
   - `CLOUDINARY_API_SECRET`
   - `PHONEPE_MODE`
   - `PHONEPE_DEV_REDIRECT_URL` (development)
   - `PHONEPE_PROD_REDIRECT_URL` (production)
   - `PHONEPE_SANDBOX_API_BASE_URL`
   - `PHONEPE_SANDBOX_AUTH_URL`
   - `PHONEPE_SANDBOX_CLIENT_ID`
   - `PHONEPE_SANDBOX_CLIENT_SECRET`
   - `PHONEPE_SANDBOX_CLIENT_VERSION`
   - `PHONEPE_SANDBOX_MERCHANT_ID`
   - `PHONEPE_PRODUCTION_CLIENT_ID`
   - `PHONEPE_PRODUCTION_CLIENT_SECRET`
   - `PHONEPE_PRODUCTION_CLIENT_VERSION`
   - `PHONEPE_PRODUCTION_MERCHANT_ID`
   - `PHONEPE_PRODUCTION_API_BASE_URL`
   - `PHONEPE_PRODUCTION_AUTH_URL`
