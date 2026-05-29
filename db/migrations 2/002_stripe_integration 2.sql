-- 002: Add Stripe integration columns
-- Adds stripe_customer_id to account for mapping Conduit accounts to Stripe customers.
-- Adds provider columns to payment_method for Stripe token storage.

ALTER TABLE account ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT UNIQUE;
CREATE INDEX IF NOT EXISTS idx_account_stripe_customer ON account (stripe_customer_id) WHERE stripe_customer_id IS NOT NULL;

ALTER TABLE payment_method ADD COLUMN IF NOT EXISTS provider TEXT DEFAULT 'stripe';
ALTER TABLE payment_method ADD COLUMN IF NOT EXISTS provider_token TEXT;
CREATE INDEX IF NOT EXISTS idx_payment_method_provider_token ON payment_method (provider_token) WHERE provider_token IS NOT NULL;

ALTER TABLE transaction ADD COLUMN IF NOT EXISTS reference TEXT;
CREATE INDEX IF NOT EXISTS idx_transaction_reference ON transaction (reference) WHERE reference IS NOT NULL;
