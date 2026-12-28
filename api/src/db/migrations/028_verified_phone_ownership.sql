-- 028_verified_phone_ownership.sql
-- A phone number belongs to an account only once that account has verified it.
-- Before that it is just what someone typed: several accounts may list the same
-- number, and none of them can use it to sign in, get WhatsApp links or claim
-- orders. Without this, anyone could register with a stranger's number and
-- receive the stranger's sign-in and claim links into their own account.

DROP INDEX IF EXISTS customers_phone_unique;

CREATE UNIQUE INDEX IF NOT EXISTS customers_verified_phone_unique
  ON customers (phone)
  WHERE phone IS NOT NULL AND phone_verified;

CREATE INDEX IF NOT EXISTS customers_phone_idx ON customers (phone);

-- Magic-link tokens name the account they were issued for, so a link can only
-- ever act on that account (never "whichever account has this phone").
ALTER TABLE phone_otps
  ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES customers(id) ON DELETE CASCADE;

-- Tokens issued before this migration name no account: retire them.
UPDATE phone_otps SET used_at = NOW() WHERE used_at IS NULL AND customer_id IS NULL;
