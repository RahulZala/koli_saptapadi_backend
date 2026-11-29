BEGIN;

ALTER TABLE subscription_payments
  DROP COLUMN IF EXISTS payment_id,
  DROP COLUMN IF EXISTS payment_gateway;

COMMIT;
