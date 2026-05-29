-- 010: Technician roster + dispatch assignment
--
-- Adds a technician table (the ISP's field workforce) and a
-- dispatch_assignment table that links tickets to technicians with
-- a scheduled time window and a status state machine.
--
-- Design notes:
--   * A ticket can have multiple assignments over its lifetime (e.g.
--     no-show then rebook), but only one non-terminal assignment at a
--     time is enforced at the API layer via overlap checking.
--   * skills is a TEXT[] rather than a join table because the set is
--     small and operator-defined; no FK needed.
--   * home_service_location_id lets the dispatch board pre-filter nearby
--     techs in a future phase; not used in v1 routing logic.

BEGIN;

-- ============================================================================
-- Enums
-- ============================================================================

CREATE TYPE technician_status AS ENUM (
    'active',
    'on_leave',
    'inactive'
);

CREATE TYPE dispatch_status AS ENUM (
    'scheduled',
    'en_route',
    'on_site',
    'completed',
    'cancelled',
    'no_show'
);

-- ============================================================================
-- technician
-- ============================================================================

CREATE TABLE technician (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_number         TEXT UNIQUE NOT NULL,
    first_name              TEXT NOT NULL,
    last_name               TEXT NOT NULL,
    email                   TEXT UNIQUE,
    phone                   TEXT,
    status                  technician_status NOT NULL DEFAULT 'active',
    skills                  TEXT[] NOT NULL DEFAULT '{}',
    home_service_location_id UUID REFERENCES service_location(id),
    notes                   TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX technician_status_active_idx ON technician(status) WHERE status = 'active';

-- ============================================================================
-- dispatch_assignment
-- ============================================================================

CREATE TABLE dispatch_assignment (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id       UUID NOT NULL REFERENCES ticket(id) ON DELETE CASCADE,
    technician_id   UUID NOT NULL REFERENCES technician(id),
    scheduled_start TIMESTAMPTZ NOT NULL,
    scheduled_end   TIMESTAMPTZ NOT NULL,
    status          dispatch_status NOT NULL DEFAULT 'scheduled',
    en_route_at     TIMESTAMPTZ,
    arrived_at      TIMESTAMPTZ,
    completed_at    TIMESTAMPTZ,
    notes           TEXT,
    assigned_by     TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT scheduled_window_valid CHECK (scheduled_end > scheduled_start)
);

CREATE INDEX dispatch_assignment_technician_day_idx
    ON dispatch_assignment(technician_id, scheduled_start);
CREATE INDEX dispatch_assignment_ticket_idx
    ON dispatch_assignment(ticket_id);
CREATE INDEX dispatch_assignment_status_idx
    ON dispatch_assignment(status) WHERE status IN ('scheduled', 'en_route', 'on_site');

-- ============================================================================
-- updated_at triggers (mirrors 009_ticketing.sql pattern via pg function)
-- ============================================================================

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER technician_updated_at
    BEFORE UPDATE ON technician
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER dispatch_assignment_updated_at
    BEFORE UPDATE ON dispatch_assignment
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
