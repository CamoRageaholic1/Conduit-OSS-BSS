-- Creates the Temporal database on the same Postgres instance as Conduit.
-- The conduit database is created automatically via POSTGRES_DB env var.
-- This script runs on first init only (docker-entrypoint-initdb.d).

CREATE DATABASE temporal;
CREATE USER temporal WITH PASSWORD 'temporal_dev';
GRANT ALL PRIVILEGES ON DATABASE temporal TO temporal;

-- Temporal visibility store (same instance, separate DB)
CREATE DATABASE temporal_visibility;
GRANT ALL PRIVILEGES ON DATABASE temporal_visibility TO temporal;
