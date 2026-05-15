-- Migration 011: technician work schedules + exceptions.
--
-- Phase 6 added technicians and dispatch_assignment with overlap prevention.
-- This migration adds the "is this tech *supposed* to be working when you
-- want to dispatch them?" layer used by the Phase 8 availability picker.
--
-- Model:
--   technician_schedule           -- recurring weekly pattern (Mon-Fri 8-5 etc.)
--   technician_schedule_exception -- one-off changes (PTO, sick, training,
--                                    on-call coverage, extra shift)
--
-- weekday convention matches Postgres EXTRACT(DOW FROM ts):
--   0 = Sunday, 1 = Monday, ..., 6 = Saturday.

BEGIN;

CREATE TABLE IF NOT EXISTS technician_schedule (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    technician_id   UUID NOT NULL REFERENCES technician(id) ON DELETE CASCADE,
    weekday         SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    start_time      TIME NOT NULL,
    end_time        TIME NOT NULL,
    effective_from  DATE NOT NULL DEFAULT CURRENT_DATE,
    effective_until DATE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT schedule_time_valid CHECK (end_time > start_time),
    CONSTRAINT schedule_effective_valid CHECK (
        effective_until IS NULL OR effective_until >= effective_from
    )
);
CREATE INDEX technician_schedule_tech_idx
    ON technician_schedule(technician_id);
CREATE INDEX technician_schedule_active_idx
    ON technician_schedule(technician_id, weekday)
    WHERE effective_until IS NULL;

CREATE TYPE schedule_exception_kind AS ENUM (
    'pto',
    'sick',
    'training',
    'on_call',
    'extra_shift',
    'unavailable'
);

CREATE TABLE IF NOT EXISTS technician_schedule_exception (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    technician_id UUID NOT NULL REFERENCES technician(id) ON DELETE CASCADE,
    kind          schedule_exception_kind NOT NULL,
    starts_at     TIMESTAMPTZ NOT NULL,
    ends_at       TIMESTAMPTZ NOT NULL,
    notes         TEXT,
    created_by    TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT exception_window_valid CHECK (ends_at > starts_at)
);
CREATE INDEX technician_schedule_exception_tech_window_idx
    ON technician_schedule_exception(technician_id, starts_at, ends_at);
CREATE INDEX technician_schedule_exception_kind_idx
    ON technician_schedule_exception(kind, starts_at);

CREATE TRIGGER technician_schedule_updated_at
    BEFORE UPDATE ON technician_schedule
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER technician_schedule_exception_updated_at
    BEFORE UPDATE ON technician_schedule_exception
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
