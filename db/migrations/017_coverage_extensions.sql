-- Migration 017: Coverage Area extensions
-- Adds slug, notes, is_active, override_price_cents to coverage_area/product_coverage,
-- adds a spatial index, and a helper function for point-in-coverage lookup.

BEGIN;

ALTER TABLE coverage_area
  ADD COLUMN IF NOT EXISTS slug        TEXT,
  ADD COLUMN IF NOT EXISTS notes       TEXT,
  ADD COLUMN IF NOT EXISTS is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS updated_at  TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE coverage_area SET slug = id::TEXT WHERE slug IS NULL;
ALTER TABLE coverage_area ALTER COLUMN slug SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_coverage_area_slug ON coverage_area (slug);
CREATE INDEX IF NOT EXISTS idx_coverage_area_boundary ON coverage_area USING GIST (boundary);

ALTER TABLE product_coverage
  ADD COLUMN IF NOT EXISTS override_price_cents BIGINT;

CREATE OR REPLACE FUNCTION coverage_areas_for_point(p_lng DOUBLE PRECISION, p_lat DOUBLE PRECISION)
RETURNS TABLE (coverage_area_id UUID)
LANGUAGE sql STABLE AS $$
  SELECT id
  FROM   coverage_area
  WHERE  is_active = TRUE
    AND  boundary IS NOT NULL
    AND  ST_Contains(boundary::geometry, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326));
$$;

COMMIT;
