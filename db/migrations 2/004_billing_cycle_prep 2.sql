-- 004: Billing cycle preparation
-- Fixes schema gaps discovered during billing workflow build:
--   1. subscription.quantity — referenced by invoice generation but missing from schema
--   2. invoice.paid_at — referenced by charge/webhook handlers but missing
--   3. invoice_number sequence — auto-generate invoice numbers
--   4. billing_run table — tracks each billing cycle execution for audit/idempotency

BEGIN;

-- ============================================================================
-- 1. Add quantity to subscription (default 1, used for line item calculation)
-- ============================================================================

ALTER TABLE subscription ADD COLUMN IF NOT EXISTS quantity INT NOT NULL DEFAULT 1;

-- ============================================================================
-- 2. Add paid_at to invoice (timestamp when payment confirmed)
-- ============================================================================

ALTER TABLE invoice ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

-- ============================================================================
-- 3. Invoice number sequence
-- Format: INV-YYYYMM-NNNNNN (e.g., INV-202605-000001)
-- The API and workflow use this to generate human-readable invoice numbers.
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS invoice_number_seq START WITH 1;

-- ============================================================================
-- 4. Billing run tracking — one row per billing cycle execution
-- Provides idempotency (don't double-bill) and audit trail.
-- ============================================================================

CREATE TABLE IF NOT EXISTS billing_run (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),

  -- What triggered this run
  run_date        DATE NOT NULL,               -- the billing date this run covers
  billing_day     INT NOT NULL,                -- which billing_day cohort (1-28)

  -- Temporal tracking
  workflow_id     TEXT,                         -- Temporal workflow ID for correlation

  -- Results
  accounts_billed INT DEFAULT 0,
  invoices_created INT DEFAULT 0,
  total_charged_cents BIGINT DEFAULT 0,
  charges_succeeded INT DEFAULT 0,
  charges_failed  INT DEFAULT 0,

  -- Status
  status          TEXT NOT NULL DEFAULT 'running',  -- running, completed, failed
  error_message   TEXT,

  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Prevent double-billing: only one successful run per date + billing_day
CREATE UNIQUE INDEX IF NOT EXISTS uq_billing_run_date_day
  ON billing_run (run_date, billing_day)
  WHERE status != 'failed';

CREATE INDEX IF NOT EXISTS idx_billing_run_status ON billing_run (status);
CREATE INDEX IF NOT EXISTS idx_billing_run_date ON billing_run (run_date);

COMMIT;
