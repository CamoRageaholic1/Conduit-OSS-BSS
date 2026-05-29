-- 009: Ticketing
--
-- The customer-support / field-ops queue. Every inbound contact, every
-- workflow side-effect that needs human follow-up (stuck provisioning,
-- delinquent account, "I want to cancel", "fiber cut", "router won't
-- connect"), gets a row here.
--
-- Design notes:
--   * Tickets can link to one account, one invoice, one subscription, or
--     none (area-outage tickets aren't account-scoped). The optional FKs
--     reflect that.
--   * Parent/child linking allows grouping many ticket reports under one
--     outage ticket (operator manually links; outage clustering by
--     geography is a later phase).
--   * SLA columns are computed at insert time from priority+type. A
--     companion Temporal workflow (SlaMonitorWorkflow) wakes at each
--     threshold and fires an alert if the ticket hasn't transitioned.
--     Schema stores the deadline; enforcement is in the workflow.
--   * Comments live in their own table for thread ordering + future
--     attachment support; the audit-log table is for state changes,
--     not customer conversation.

BEGIN;

-- ============================================================================
-- Enums
-- ============================================================================

CREATE TYPE ticket_type AS ENUM (
    'support',                 -- generic customer support
    'billing_dispute',         -- "I think I was overcharged"
    'outage',                  -- service down (area or per-account)
    'install_request',         -- new service install
    'equipment_swap',          -- modem/router replacement
    'cancellation_request',    -- "I want to cancel"
    'change_request',          -- move, add static IP, plan change
    'internal'                 -- operator-to-operator notification
);

CREATE TYPE ticket_status AS ENUM (
    'new',                     -- no operator has touched it yet
    'assigned',                -- claimed by an operator/queue
    'in_progress',             -- operator actively working it
    'pending_customer',        -- waiting on customer response
    'resolved',                -- fixed; awaiting close grace period
    'closed',                  -- terminal
    'reopened'                 -- customer disputed close; back to in_progress
);

CREATE TYPE ticket_priority AS ENUM (
    'low',                     -- non-urgent questions
    'normal',                  -- default for most inbound
    'high',                    -- service degradation, billing problem
    'urgent'                   -- service down, security incident
);

CREATE TYPE ticket_source AS ENUM (
    'phone',
    'email',
    'web',
    'sms',
    'walk_in',
    'internal',                -- operator-created
    'workflow'                 -- auto-created by a Temporal workflow
);

-- ============================================================================
-- ticket_number sequence
-- ============================================================================
-- TKT-YYYYMM-NNNNNN, e.g. TKT-202605-000001
CREATE SEQUENCE IF NOT EXISTS ticket_number_seq START WITH 1;

-- ============================================================================
-- ticket
-- ============================================================================

CREATE TABLE IF NOT EXISTS ticket (
    id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ticket_number       TEXT UNIQUE NOT NULL,

    -- Linkage. All optional -- area-outage tickets may have none of these.
    account_id          UUID REFERENCES account(id),
    service_location_id UUID REFERENCES service_location(id),
    linked_invoice_id   UUID REFERENCES invoice(id),
    linked_subscription_id UUID REFERENCES subscription(id),

    -- Outage clustering: a parent ticket represents the outage event,
    -- children are individual customer reports. Operator links manually.
    parent_ticket_id    UUID REFERENCES ticket(id),

    type                ticket_type NOT NULL,
    status              ticket_status NOT NULL DEFAULT 'new',
    priority            ticket_priority NOT NULL DEFAULT 'normal',
    source              ticket_source NOT NULL,

    subject             TEXT NOT NULL,
    description         TEXT,

    -- Assignment: queue is the team (tier1/billing/field-ops/...);
    -- assigned_to is the specific operator who claimed it. A ticket can
    -- sit in a queue without an individual assignee.
    assigned_queue      TEXT,
    assigned_to         UUID REFERENCES app_user(id),

    -- SLA deadlines computed at insert from priority+type. Enforcement
    -- (alerting on breach) lives in SlaMonitorWorkflow.
    sla_response_due    TIMESTAMPTZ,    -- by when an operator must first respond
    sla_resolution_due  TIMESTAMPTZ,    -- by when the ticket must be resolved

    -- Lifecycle timestamps
    opened_by           TEXT NOT NULL,  -- email of operator who opened (or 'workflow')
    opened_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    first_response_at   TIMESTAMPTZ,    -- first comment / status change after 'new'
    resolved_at         TIMESTAMPTZ,    -- moved to 'resolved'
    closed_at           TIMESTAMPTZ,    -- moved to 'closed' (terminal)

    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Hot path: queue views filter on (status, priority).
CREATE INDEX IF NOT EXISTS idx_ticket_status_priority
    ON ticket (status, priority);

-- "My queue" view: assigned to me + still open.
CREATE INDEX IF NOT EXISTS idx_ticket_assigned_open
    ON ticket (assigned_to) WHERE status NOT IN ('closed', 'resolved');

-- Per-account history.
CREATE INDEX IF NOT EXISTS idx_ticket_account
    ON ticket (account_id) WHERE account_id IS NOT NULL;

-- Outage children grouping.
CREATE INDEX IF NOT EXISTS idx_ticket_parent
    ON ticket (parent_ticket_id) WHERE parent_ticket_id IS NOT NULL;

-- Queue + type filtering.
CREATE INDEX IF NOT EXISTS idx_ticket_queue ON ticket (assigned_queue);
CREATE INDEX IF NOT EXISTS idx_ticket_type ON ticket (type);

-- SLA monitoring: open tickets with a future deadline.
CREATE INDEX IF NOT EXISTS idx_ticket_sla_open
    ON ticket (sla_resolution_due)
    WHERE status NOT IN ('closed', 'resolved');

-- ============================================================================
-- ticket_comment
-- ============================================================================
-- Threaded notes attached to a ticket. is_customer_visible distinguishes
-- internal-only notes from messages the customer should see (or could see
-- in a future customer portal).

CREATE TABLE IF NOT EXISTS ticket_comment (
    id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ticket_id           UUID NOT NULL REFERENCES ticket(id) ON DELETE CASCADE,

    author              TEXT NOT NULL,   -- email of operator (or 'workflow', 'system')
    body                TEXT NOT NULL,
    is_customer_visible BOOLEAN NOT NULL DEFAULT false,

    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_comment_ticket
    ON ticket_comment (ticket_id, created_at);

COMMIT;
