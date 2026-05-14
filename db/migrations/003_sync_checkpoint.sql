-- 003: Sync checkpoint table for tracking polling diff pod state.

CREATE TABLE IF NOT EXISTS sync_checkpoint (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity      TEXT NOT NULL,
    last_sync   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    details     JSONB,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sync_checkpoint_entity ON sync_checkpoint (entity, last_sync DESC);
