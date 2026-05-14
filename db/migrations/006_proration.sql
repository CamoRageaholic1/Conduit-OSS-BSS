-- 006: Proration support
--
-- Hybrid timing model:
--   * Upgrades / adds         -> issued as a one-off invoice immediately
--                                (uses existing invoice + invoice_line tables;
--                                 invoice_line already has is_prorated /
--                                 proration_start / proration_end columns
--                                 from migration 001)
--   * Downgrades / removes    -> queued in account_credit and consumed by the
--                                next monthly invoice as a negative line item
--
-- Why a separate table for credits instead of a column on account:
--   - Audit trail of *why* a credit exists (proration vs goodwill vs manual)
--   - Multiple credits can stack and apply in one invoice
--   - We can track which invoice consumed each credit (applied_to_invoice_id)
--   - Credits can be voided without touching the account balance directly

BEGIN;

CREATE TABLE IF NOT EXISTS account_credit (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id      UUID NOT NULL REFERENCES account(id),

  -- Positive integer cents. Applied to an invoice as a NEGATIVE line item.
  -- We store positive so the math is obvious: "$15 credit" = amount_cents=1500.
  amount_cents    BIGINT NOT NULL CHECK (amount_cents > 0),

  -- Why the credit exists. Free-text for now; values we emit from code:
  --   'proration_downgrade' -- mid-cycle downgrade unused portion
  --   'proration_cancel'    -- mid-cycle cancellation unused portion
  --   'manual'              -- operator-issued (future admin UI)
  --   'goodwill'            -- support credit (future admin UI)
  reason          TEXT NOT NULL,
  description     TEXT,                          -- human-readable for line item

  -- Lifecycle:
  --   'pending' -- waiting to be applied to a future invoice
  --   'applied' -- consumed by an invoice (see applied_to_invoice_id)
  --   'void'    -- manually voided, do not apply
  status          TEXT NOT NULL DEFAULT 'pending',

  applied_to_invoice_id UUID REFERENCES invoice(id),
  applied_at      TIMESTAMPTZ,

  -- For proration credits, the subscription whose change triggered the credit.
  -- Null for manual/goodwill credits.
  source_subscription_id UUID REFERENCES subscription(id),

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_account_credit_account ON account_credit (account_id);
CREATE INDEX IF NOT EXISTS idx_account_credit_status ON account_credit (status);
-- Hot path during invoice generation: find pending credits for this account.
CREATE INDEX IF NOT EXISTS idx_account_credit_pending
  ON account_credit (account_id) WHERE status = 'pending';

COMMIT;
