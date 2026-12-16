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

## 3. Razorpay Payment Setup

1. Enable Razorpay Payment Gateway for the merchant account and create test and live API keys in the Razorpay Dashboard.
2. Use test keys for local development:
   ```env
   NODE_ENV=development
   RAZORPAY_MODE=test
   RAZORPAY_KEY_ID=rzp_test_...
   RAZORPAY_KEY_SECRET=...
   ```
3. Configure the production API environment with `NODE_ENV=production`, `RAZORPAY_MODE=production`, `RAZORPAY_KEY_ID` (the `rzp_live_...` key ID), and `RAZORPAY_KEY_SECRET`. Store the secret only in the hosting provider's encrypted environment variables; never place it in Android resources, source control, or client responses. The API returns only the public Key ID to the Android app. Production mode rejects test keys, and test mode rejects live keys.
4. The authenticated `/api/subscription/create_order` endpoint creates each order on Razorpay using the selected plan price from the database, then stores the pending local order. The Android app opens Razorpay Checkout with that server-created order. On success it sends `order_id`, `payment_id`, and `signature` to `/api/subscription/subscribe_plan`. The API verifies the HMAC signature, fetches and checks the payment/order/amount/currency with Razorpay, captures authorized payments, and activates the plan only after capture. `/api/subscription/check_order_status` can reconcile a completed payment if the app callback is interrupted.
5. Test the complete flow with Razorpay test keys before changing the production environment to live keys. Keep production credentials out of local development.

The Android release build already targets the production API URL in `RetrofitRestClient`; debug builds continue to use the configured local API address.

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
   - `RAZORPAY_MODE` (`production` in the production environment)
   - `RAZORPAY_KEY_ID` (live key ID in production)
   - `RAZORPAY_KEY_SECRET` (live secret in production)
