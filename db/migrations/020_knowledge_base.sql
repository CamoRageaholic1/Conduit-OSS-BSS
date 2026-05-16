-- Migration 020: Knowledge Base
-- Operator-facing article store with full-text search, tagging, and view tracking.

CREATE TABLE kb_article (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            TEXT NOT NULL UNIQUE,
  title           TEXT NOT NULL,
  summary         TEXT,
  body            TEXT NOT NULL,
  is_published    BOOLEAN NOT NULL DEFAULT FALSE,
  author          TEXT,
  view_count      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  search_tsv      TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(summary, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(body, '')), 'C')
  ) STORED
);

CREATE INDEX kb_article_search_idx ON kb_article USING GIN(search_tsv);
CREATE INDEX kb_article_published_idx ON kb_article(is_published, updated_at DESC) WHERE is_published = TRUE;

CREATE TABLE kb_tag (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL
);

CREATE TABLE kb_article_tag (
  article_id      UUID NOT NULL REFERENCES kb_article(id) ON DELETE CASCADE,
  tag_id          UUID NOT NULL REFERENCES kb_tag(id)     ON DELETE CASCADE,
  PRIMARY KEY (article_id, tag_id)
);

CREATE TRIGGER kb_article_updated_at
  BEFORE UPDATE ON kb_article FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO kb_tag (slug, name) VALUES
  ('billing',       'Billing'),
  ('dunning',       'Dunning'),
  ('install',       'Install'),
  ('outage',        'Outage'),
  ('cpe',           'CPE / Equipment'),
  ('calix',         'Calix'),
  ('refund',        'Refunds'),
  ('onboarding',    'Onboarding')
ON CONFLICT (slug) DO NOTHING;

-- Placeholder articles for operators to flesh out. Not published.
INSERT INTO kb_article (slug, title, summary, body, is_published, author) VALUES
(
  'customer-reports-no-internet',
  'Customer reports no internet',
  'Quick checks for a customer who calls in with no internet. Covers ONT status, Calix provisioning, and escalation path.',
  E'## First steps\n\n1. Ask the customer to power-cycle the ONT and router (unplug 30 s).\n2. Pull the account in Conduit and confirm subscription status is **active**.\n3. Check Calix for ONT registration. If the ONT shows offline, open an outage ticket.\n\n## Calix check\n\n- Log in to Calix SMx.\n- Search by ONT serial or account number.\n- If the ONT is deregistered, re-provision using the Calix provisioning workflow.\n\n## Escalation\n\nIf the ONT is online in Calix but the customer still has no service, escalate to Level 2 with ONT serial, account number, and Calix job ID.',
  FALSE,
  'editor@conduit.local'
),
(
  'refund-partially-paid-invoice',
  'Refund a partially-paid invoice',
  'Steps to issue a partial refund when a customer has overpaid or was billed incorrectly for a partial month.',
  E'## When to use this\n\nUse when the customer paid part of an invoice and is owed money back -- for example, a billing dispute resolved in their favor.\n\n## Steps\n\n1. Open the invoice in **Accounts > Invoices**.\n2. Click **Refund** and enter the amount in cents.\n3. Add a short reason (visible in audit log).\n4. Confirm. The refund posts back to the payment method on file.\n\n## Notes\n\n- Refunds appear on the next billing statement.\n- If the original charge was more than 90 days ago, issue an account credit instead.',
  FALSE,
  'editor@conduit.local'
),
(
  'fiber-cut-response-checklist',
  'Fiber cut response checklist',
  'Field and NOC checklist for responding to a reported fiber cut. Covers ticket creation, crew dispatch, and customer communication.',
  E'## On receiving a fiber-cut report\n\n1. Open an **outage** ticket with priority **urgent**.\n2. Identify affected accounts by service location cluster.\n3. Dispatch the on-call fiber crew via the Dispatch board.\n\n## NOC actions\n\n- Monitor ONT registration counts in Calix for the affected node.\n- Post an internal comment every 30 minutes with crew status.\n- Send a customer-visible comment when the estimated restore time is known.\n\n## Resolution\n\n1. Confirm ONTs are re-registering in Calix.\n2. Resolve the outage ticket.\n3. Log root cause in the ticket description for post-incident review.',
  FALSE,
  'editor@conduit.local'
);
