# Endpoint Verification & Testing Guide

Use these cURL commands to verify that the Express endpoints match original PHP contracts.

---

## 1. Authentication Endpoints

### Send OTP
```bash
curl -X POST http://localhost:3000/api/calls/send_otp \
  -H "Content-Type: application/json" \
  -d '{"phone": "9876543210"}'
```

### Verify OTP
```bash
curl -X POST http://localhost:3000/api/calls/verify_otp \
  -H "Content-Type: application/json" \
  -d '{"phone": "9876543210", "otp": "123456"}'
```

---

## 2. Profile Endpoints

### Get Complete Profile
```bash
curl -X POST http://localhost:3000/api/calls/my_profile \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -H "Content-Type: application/json"
```

### Manage Basic Details
```bash
curl -X POST http://localhost:3000/api/calls/manage_basic_details \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "first_name": "Ramesh",
    "last_name": "Thakor",
    "gender": "male",
    "dob": "1995-05-15",
    "profile_for": "Self",
    "email": "ramesh@example.com",
    "sub_caste": "Koli"
  }'
```

---

## 3. Location & Master Data

### Get States
```bash
curl -X POST http://localhost:3000/api/calls/get_states
```

### Get Districts
```bash
curl -X POST http://localhost:3000/api/calls/get_districts \
  -H "Content-Type: application/json" \
  -d '{"state_id": 1}'
```

### Admin master-data management

Admin login is a two-step WhatsApp OTP flow:

1. `POST /api/admin/auth/login` with email and password. A successful password check sends an OTP to the admin's configured WhatsApp number.
2. `POST /api/admin/auth/verify-otp` with the same email and received OTP. The response contains the admin JWT.

The admin token is returned by `/api/admin/auth/verify-otp`. Use it for these protected endpoints:

```text
GET    /api/admin/master-data
POST   /api/admin/master-data/states
POST   /api/admin/master-data/districts
POST   /api/admin/master-data/cities
POST   /api/admin/master-data/sub_castes
PATCH  /api/admin/master-data/{states|districts|cities|sub_castes}/:id
DELETE /api/admin/master-data/{states|districts|cities|sub_castes}/:id
Authorization: Bearer <admin-token>
```

Districts require `state_id`; cities require `district_id`; all creates and edits require `name`. Sub-caste `PATCH` also accepts `is_active: true|false`. Deleting a sub-caste disables it so existing profiles remain valid. Location deletion returns `409` while child locations or user addresses still reference the record.

These endpoints use the existing `states`, `districts`, `cities`, `sub_castes`, and `user_addresses` tables; no schema migration is required.

---

## 4. Legacy Route Aliasing Test

Test calling the legacy `.php` filename:
```bash
curl -X POST http://localhost:3000/api/calls/send_otp.php \
  -H "Content-Type: application/json" \
  -d '{"phone": "9876543210"}'
```

## 5. PhonePe Subscription Payments

Configure PhonePe sandbox credentials and run `npm run test:phonepe` to test SDK order-token creation and server-side payment verification without calling PhonePe.

The mobile app must call authenticated `create_order` with a `plan_id`. Its response separates the two order IDs:

- `data.order_id`: your merchant order ID; send this to the backend status endpoint.
- `data.sdk_order_id` and `data.order_token`: pass these to PhonePe's Android SDK.
- `data.merchant_id`, `data.flow_id`, and `data.environment`: use these to initialize the SDK. `SANDBOX` maps to `PhonePeEnvironment.SANDBOX`; `RELEASE` maps to `PhonePeEnvironment.RELEASE`.
- Configure `PHONEPE_DEV_REDIRECT_URL` and `PHONEPE_PROD_REDIRECT_URL` as public HTTPS URLs; the server selects one using `NODE_ENV` and includes it in PhonePe's `paymentFlow.merchantUrls.redirectUrl`. The return page does not itself confirm payment. A local `http://192.168.x.x:3000` Android API base URL is separate and must not be used as the PhonePe redirect URL.

In the SDK activity-result callback, call authenticated `POST /api/calls/check_order_status` with `{"order_id":"<data.order_id>"}`. Example terminal response:

```json
{
  "success": 1,
  "message": "Payment completed",
  "data": {
    "order_id": "KOLI_...",
    "status": "success",
    "phonepe_status": "COMPLETED",
    "transaction_id": "..."
  }
}
```

`data.status` is `success`, `failed`, or `pending`, based on the server's PhonePe status query. Poll again after a delay when pending; never trust the SDK callback alone as proof of payment. Native Android SDK wiring is not included in this backend repository.

For PhonePe HTTP 5xx, rate-limit, timeout, or network failures, `create_order` returns a user-friendly temporary-unavailability message while retaining diagnostic fields such as `error_stage` and `error_code`. The app should display `message`; the backend does not impose a retry cooldown.

Run `npm run test:otp-timezone` to verify OTP expiry is generated and checked using the database clock.

API timestamp fields are returned as `YYYY-MM-DD HH:mm:ss` in the configured `TIMEZONE` (default `Asia/Kolkata`). Run `npm run test:timezone-format` to verify the API formatting and date-only values. After running `20261128_database_timestamps_ist.sql`, timestamp columns use `TIMESTAMPTZ` and database sessions for the migration role display them in `Asia/Kolkata`; the stored instants are preserved.
