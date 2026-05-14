-- 007: Account provisioning workflow tracking
-- Mirrors dunning_run / billing_run. One row per provisioning workflow
-- execution, lifecycle:
--   created -> awaiting_calix -> calix_active -> welcomed -> active
-- or
--   created -> awaiting_calix -> expired   (Calix signal never arrived)
--   created -> awaiting_calix -> cancelled (operator killed it)

BEGIN;

CREATE TABLE IF NOT EXISTS provisioning_run (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id      UUID NOT NULL REFERENCES account(id),
  workflow_id     TEXT NOT NULL,

  -- Stage tracking. Values map to workflow milestones:
  --   'created'         -- account row created, workflow started
  --   'awaiting_calix'  -- activate_via_calix returned a job_id, waiting on signal
  --   'calix_active'    -- calix_activated signal arrived
  --   'welcomed'        -- welcome email sent
  --   'active'          -- account.status flipped to 'active', done
  current_stage   TEXT NOT NULL DEFAULT 'created',

  -- Provider-side correlation. NULL until activate_via_calix completes.
  -- When the Calix webhook fires later, the API will look up the run by
  -- this column and signal the right workflow.
  calix_job_id    TEXT,

  -- Lifecycle status.
  status          TEXT NOT NULL DEFAULT 'running',  -- running, completed
  -- Set when status flips to 'completed':
  --   'activated' -- workflow walked the full happy path
  --   'expired'   -- calix_activated signal timeout fired
  --   'cancelled' -- operator stopped the workflow
  resolution      TEXT,

  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- At most one running provisioning per account at a time.
-- Same partial-unique-index pattern as dunning_run; ON CONFLICT inference
-- requires repeating the predicate (not ON CONSTRAINT).
CREATE UNIQUE INDEX IF NOT EXISTS uq_provisioning_active_account
  ON provisioning_run (account_id)
  WHERE status = 'running';

CREATE INDEX IF NOT EXISTS idx_provisioning_status ON provisioning_run (status);
CREATE INDEX IF NOT EXISTS idx_provisioning_stage ON provisioning_run (current_stage);
-- Hot path: Calix webhook -> find the run by job_id -> signal its workflow.
CREATE INDEX IF NOT EXISTS idx_provisioning_calix_job
  ON provisioning_run (calix_job_id) WHERE calix_job_id IS NOT NULL;

COMMIT;
