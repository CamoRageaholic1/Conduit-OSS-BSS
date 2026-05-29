-- 008: Users + authentication
--
-- Local user table for operator login. Passwords are bcrypt hashes.
-- Tokens are stateless JWTs signed by the API; nothing about the JWT
-- lifecycle lives in the DB (no session table, no refresh tokens yet).
-- Add a session/refresh-token table if/when we add token rotation.
--
-- Roles are stored as a text column with a check constraint -- simple
-- enum-with-CHECK rather than a Postgres ENUM type so we can extend
-- the role set without an ALTER TYPE migration. The application also
-- enforces these strings, so DB + app stay aligned.

BEGIN;

-- CITEXT for case-insensitive email matching. Must run before the
-- column type is referenced below.
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE IF NOT EXISTS app_user (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email           CITEXT UNIQUE NOT NULL,
  password_hash   TEXT NOT NULL,

  display_name    TEXT,

  -- Role enforced by check constraint. Order matters for code that
  -- compares roles by hierarchy (admin > operator > read_only).
  role            TEXT NOT NULL DEFAULT 'read_only'
                  CHECK (role IN ('admin', 'operator', 'read_only')),

  -- Lifecycle: 'active' can log in; 'disabled' rejects login but
  -- preserves history (don't delete users, just disable).
  status          TEXT NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'disabled')),

  last_login_at   TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Email is unique case-insensitively (CITEXT). Index for login lookup
-- isn't strictly needed (UNIQUE already creates one) but adding an
-- explicit one with a partial filter on active status speeds up the
-- hot path.
CREATE INDEX IF NOT EXISTS idx_app_user_active_email
  ON app_user (email) WHERE status = 'active';

COMMIT;
