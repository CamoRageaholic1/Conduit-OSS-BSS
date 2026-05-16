-- 015: Org-level settings singleton
--
-- Single-row config table. The CHECK (id = 1) constraint + DEFAULT 1
-- enforce exactly one row forever. The migration seeds it so the API
-- can always SELECT without an EXISTS guard.

BEGIN;

CREATE TABLE IF NOT EXISTS org_settings (
  id                   INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  org_name             TEXT NOT NULL DEFAULT 'Conduit BSS',
  bills_from_name      TEXT,
  bills_from_email     TEXT,
  bills_from_phone     TEXT,
  support_email        TEXT,
  support_phone        TEXT,
  mailing_address      TEXT,
  default_ticket_queue TEXT DEFAULT 'tier1',
  business_hours       JSONB NOT NULL DEFAULT '{"mon":["08:00","17:00"],"tue":["08:00","17:00"],"wed":["08:00","17:00"],"thu":["08:00","17:00"],"fri":["08:00","17:00"]}'::jsonb,
  time_zone            TEXT NOT NULL DEFAULT 'America/New_York',
  currency             TEXT NOT NULL DEFAULT 'USD',
  invoice_terms_days   INTEGER NOT NULL DEFAULT 30,
  invoice_footer_text  TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO org_settings (id) VALUES (1)
  ON CONFLICT (id) DO NOTHING;

CREATE TRIGGER org_settings_updated_at
  BEFORE UPDATE ON org_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
