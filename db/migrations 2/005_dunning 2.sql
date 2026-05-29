-- 005: Dunning workflow tracking
-- One row per dunning workflow execution. Mirrors the billing_run pattern.
--
-- Dunning is per-invoice (not per-account): a customer with two failed
-- invoices gets two dunning_run rows running concurrently. The first to
-- reach the suspend/cancel stage takes the action; the second is a no-op
-- because account.status is already updated.

BEGIN;

CREATE TABLE IF NOT EXISTS dunning_run (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  invoice_id      UUID NOT NULL REFERENCES invoice(id),
  account_id      UUID NOT NULL REFERENCES account(id),
  workflow_id     TEXT NOT NULL,

  -- Stage tracking. Values map 1:1 to workflow timer boundaries:
  --   'started'           — workflow started, no action yet
  --   'reminder_sent'     — day 5 friendly reminder email sent
  --   'notice_sent'       — day 15 formal notice sent
  --   'service_suspended' — day 30 account.status='suspended', Calix called
  --   'account_cancelled' — day 60 account.status='cancelled'
  current_stage   TEXT NOT NULL DEFAULT 'started',

  -- Lifecycle status (running while workflow active; terminal otherwise)
  status          TEXT NOT NULL DEFAULT 'running',  -- running, completed
  -- Why the run ended (set when status flips to 'completed'):
  --   'paid'      — invoice paid mid-cycle (good outcome)
  --   'abandoned' — ran the full chain to cancellation (bad outcome)
  --   'cancelled' — operator stopped the workflow manually
  resolution      TEXT,

  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Idempotency guard: at most one running dunning_run per invoice.
-- A second webhook for the same invoice will short-circuit on this constraint.
CREATE UNIQUE INDEX IF NOT EXISTS uq_dunning_active_invoice
  ON dunning_run (invoice_id)
  WHERE status = 'running';

CREATE INDEX IF NOT EXISTS idx_dunning_account ON dunning_run (account_id);
CREATE INDEX IF NOT EXISTS idx_dunning_status ON dunning_run (status);
CREATE INDEX IF NOT EXISTS idx_dunning_stage ON dunning_run (current_stage);

COMMIT;
