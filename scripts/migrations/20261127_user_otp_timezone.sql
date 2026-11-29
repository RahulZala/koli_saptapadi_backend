BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'user_otps'
      AND column_name = 'expires_at'
      AND data_type = 'timestamp without time zone'
  ) THEN
    ALTER TABLE user_otps
      ALTER COLUMN expires_at TYPE TIMESTAMP WITH TIME ZONE
      USING expires_at AT TIME ZONE 'UTC';
  END IF;
END $$;

-- Invalidate existing OTPs because older API instances may have stored expiry in local time.
UPDATE user_otps
SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 minute';

COMMIT;
