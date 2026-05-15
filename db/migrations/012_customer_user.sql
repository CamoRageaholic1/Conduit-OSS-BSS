-- Migration 012: customer_user table.
--
-- Customers (residents who buy fiber service) need a separate login from
-- operators (app_user). One user per account in v1 -- keeps the auth check
-- trivial (JWT carries account_id; every customer endpoint compares directly).
--
-- set_updated_at trigger function added in migration 010.

BEGIN;

CREATE TABLE customer_user (
  id                            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id                    UUID NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  email                         TEXT NOT NULL,
  password_hash                 TEXT NOT NULL,
  last_login_at                 TIMESTAMPTZ,
  password_reset_token          TEXT,
  password_reset_token_expires  TIMESTAMPTZ,
  is_active                     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT customer_user_email_unique UNIQUE (email)
);

CREATE INDEX customer_user_account_idx ON customer_user(account_id);

CREATE TRIGGER customer_user_updated_at
    BEFORE UPDATE ON customer_user
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
