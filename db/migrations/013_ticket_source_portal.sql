-- Migration 013: add 'portal' to ticket_source enum.
--
-- The customer portal opens tickets with source='portal'. Migration 009
-- didn't include that value in the ticket_source enum, so customer-portal
-- inserts would fail with a CHECK violation. This migration adds it.

BEGIN;

ALTER TYPE ticket_source ADD VALUE IF NOT EXISTS 'portal';

COMMIT;
