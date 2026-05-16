-- Migration 019: Integrations -- API keys + outbound webhooks
--
-- Inbound integration credentials. API keys are scoped to a set of
-- read/write actions so a third-party system can have a least-privilege
-- token for a specific use case (e.g. read-only ticket viewer).
CREATE TABLE api_key (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  prefix          TEXT NOT NULL UNIQUE,           -- visible part, e.g. 'ck_live_abc123'
  hash            TEXT NOT NULL,                  -- sha256 of the full key
  scopes          TEXT[] NOT NULL DEFAULT '{}',   -- e.g. ['tickets:read','dispatch:write']
  created_by      TEXT NOT NULL,
  expires_at      TIMESTAMPTZ,
  last_used_at    TIMESTAMPTZ,
  revoked_at      TIMESTAMPTZ,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX api_key_active_idx ON api_key(prefix) WHERE revoked_at IS NULL;

CREATE TRIGGER api_key_updated_at
  BEFORE UPDATE ON api_key FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Outbound webhook subscriptions. Operators register a URL + signing
-- secret + list of event types they care about. We POST to the URL on
-- each matching event with an HMAC-SHA256 signature header.
CREATE TABLE webhook_subscription (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  url             TEXT NOT NULL,
  signing_secret  TEXT NOT NULL,                  -- random, used for HMAC
  event_types     TEXT[] NOT NULL DEFAULT '{}',   -- subscribes; '*' = all
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  description     TEXT,
  created_by      TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER webhook_subscription_updated_at
  BEFORE UPDATE ON webhook_subscription FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Every webhook delivery attempt. We keep enough history for replay
-- + debugging. Retried deliveries get separate rows so the timeline
-- is observable.
CREATE TABLE webhook_delivery (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES webhook_subscription(id) ON DELETE CASCADE,
  event_type      TEXT NOT NULL,
  event_id        UUID,                            -- correlation across retries
  payload         JSONB NOT NULL,
  status          TEXT NOT NULL,                   -- 'pending'|'success'|'failed'
  http_status     INTEGER,
  response_body   TEXT,
  attempt         INTEGER NOT NULL DEFAULT 1,
  error_message   TEXT,
  triggered_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at    TIMESTAMPTZ
);
CREATE INDEX webhook_delivery_sub_idx ON webhook_delivery(subscription_id, triggered_at DESC);
CREATE INDEX webhook_delivery_event_idx ON webhook_delivery(event_id);
CREATE INDEX webhook_delivery_failed_idx ON webhook_delivery(subscription_id, status) WHERE status = 'failed';
