DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'subscription_payments' AND column_name = 'razorpay_order_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'subscription_payments' AND column_name = 'gateway_order_id'
  ) THEN
    ALTER TABLE subscription_payments RENAME COLUMN razorpay_order_id TO gateway_order_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'subscription_payments' AND column_name = 'razorpay_payment_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'subscription_payments' AND column_name = 'gateway_transaction_id'
  ) THEN
    ALTER TABLE subscription_payments RENAME COLUMN razorpay_payment_id TO gateway_transaction_id;
  END IF;
END $$;

ALTER TABLE subscription_payments
  ADD COLUMN IF NOT EXISTS payment_gateway VARCHAR(50);

UPDATE subscription_payments
SET payment_gateway = 'razorpay'
WHERE payment_gateway IS NULL;

ALTER TABLE subscription_payments
  ALTER COLUMN payment_gateway SET DEFAULT 'razorpay',
  ALTER COLUMN payment_gateway SET NOT NULL;
