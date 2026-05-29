-- Conduit BSS — Billing Spine Schema
-- Migration 001: Core entities for accounts, products, subscriptions, billing
--
-- Every table includes source tracking columns for Gaiia import reconciliation:
--   source_system, source_id, imported_at, last_synced_at

BEGIN;

-- ============================================================================
-- Extensions
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "postgis";  -- geocoding support for service locations

-- ============================================================================
-- Enums
-- ============================================================================

CREATE TYPE account_status AS ENUM (
  'lead',
  'pending_loa',
  'pending_lop',
  'pending_customer',
  'pending_install',
  'pending',
  'active',
  'suspended',
  'cancelled'
);

CREATE TYPE account_type AS ENUM (
  'residential',
  'small_business',
  'enterprise'
);

CREATE TYPE invoice_status AS ENUM (
  'draft',
  'issued',
  'paid',
  'partial',
  'overdue',
  'void',
  'written_off'
);

CREATE TYPE payment_status AS ENUM (
  'pending',
  'completed',
  'failed',
  'refunded',
  'disputed'
);

CREATE TYPE payment_method_type AS ENUM (
  'credit_card',
  'ach',
  'check',
  'cash',
  'wire',
  'autopay'
);

CREATE TYPE subscription_status AS ENUM (
  'pending',
  'active',
  'suspended',
  'cancelled'
);

CREATE TYPE communication_channel AS ENUM (
  'email',
  'sms',
  'phone',
  'mail',
  'portal',
  'system'
);

-- ============================================================================
-- Properties (MDU containers — above service locations)
-- ============================================================================

CREATE TABLE property (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name            TEXT NOT NULL,
  property_type   TEXT,
  unit_count      INT,
  notes           TEXT,

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_property_source ON property (source_system, source_id)
  WHERE source_system IS NOT NULL;

-- ============================================================================
-- Service Locations (geocoded addresses)
-- ============================================================================

CREATE TABLE service_location (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  property_id     UUID REFERENCES property(id),

  address_line1   TEXT NOT NULL,
  address_line2   TEXT,
  city            TEXT NOT NULL,
  state           TEXT NOT NULL,
  zip             TEXT NOT NULL,
  county          TEXT,
  country         TEXT NOT NULL DEFAULT 'US',
  unit_number     TEXT,

  latitude        DOUBLE PRECISION,
  longitude       DOUBLE PRECISION,
  geom            geometry(Point, 4326),
  geocode_status  TEXT,

  serviceable     BOOLEAN DEFAULT true,
  fiber_status    TEXT,

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_service_location_source ON service_location (source_system, source_id)
  WHERE source_system IS NOT NULL;
CREATE INDEX idx_service_location_geom ON service_location USING GIST (geom);
CREATE INDEX idx_service_location_zip ON service_location (zip);

-- ============================================================================
-- Accounts
-- ============================================================================

CREATE TABLE account (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_number  TEXT UNIQUE NOT NULL,

  status          account_status NOT NULL DEFAULT 'lead',
  account_type    account_type NOT NULL DEFAULT 'residential',

  service_location_id UUID REFERENCES service_location(id),

  billing_day     INT CHECK (billing_day BETWEEN 1 AND 28),
  autopay_enabled BOOLEAN DEFAULT false,
  tax_exempt      BOOLEAN DEFAULT false,
  tax_exempt_id   TEXT,

  activated_at    TIMESTAMPTZ,
  suspended_at    TIMESTAMPTZ,
  cancelled_at    TIMESTAMPTZ,

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_account_source ON account (source_system, source_id)
  WHERE source_system IS NOT NULL;
CREATE INDEX idx_account_status ON account (status);
CREATE INDEX idx_account_type ON account (account_type);

-- ============================================================================
-- Contacts (people on an account)
-- ============================================================================

CREATE TABLE contact (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id      UUID NOT NULL REFERENCES account(id),

  first_name      TEXT NOT NULL,
  last_name       TEXT NOT NULL,
  email           TEXT,
  phone           TEXT,
  phone_secondary TEXT,

  is_primary      BOOLEAN DEFAULT false,
  role            TEXT,

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_contact_source ON contact (source_system, source_id)
  WHERE source_system IS NOT NULL;
CREATE INDEX idx_contact_account ON contact (account_id);
CREATE INDEX idx_contact_email ON contact (email) WHERE email IS NOT NULL;

-- ============================================================================
-- Labels (compliance flags, VIP, DNC, payment plans)
-- ============================================================================

CREATE TABLE label (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name            TEXT NOT NULL UNIQUE,
  color           TEXT,
  description     TEXT,
  is_system       BOOLEAN DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE account_label (
  account_id      UUID NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  label_id        UUID NOT NULL REFERENCES label(id) ON DELETE CASCADE,
  applied_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  applied_by      TEXT,
  PRIMARY KEY (account_id, label_id)
);

-- ============================================================================
-- Product Catalog
-- ============================================================================

CREATE TABLE product_category (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name            TEXT NOT NULL UNIQUE,
  parent_id       UUID REFERENCES product_category(id),
  sort_order      INT DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE product (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  category_id     UUID REFERENCES product_category(id),

  name            TEXT NOT NULL,
  description     TEXT,
  sku             TEXT UNIQUE,

  price_cents     BIGINT NOT NULL,
  price_currency  TEXT NOT NULL DEFAULT 'USD',
  billing_period  TEXT DEFAULT 'monthly',

  is_active       BOOLEAN DEFAULT true,
  available_from  DATE,
  available_until DATE,

  allowed_account_types account_type[],

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_product_source ON product (source_system, source_id)
  WHERE source_system IS NOT NULL;

-- ============================================================================
-- Coverage Areas
-- ============================================================================

CREATE TABLE coverage_area (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name            TEXT NOT NULL,
  boundary        geometry(Polygon, 4326),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE product_coverage (
  product_id      UUID NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  coverage_area_id UUID NOT NULL REFERENCES coverage_area(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, coverage_area_id)
);

-- ============================================================================
-- Bundles, Discounts, Fees
-- ============================================================================

CREATE TABLE bundle (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name            TEXT NOT NULL,
  description     TEXT,
  discount_pct    NUMERIC(5,2),
  is_active       BOOLEAN DEFAULT true,

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE bundle_product (
  bundle_id       UUID NOT NULL REFERENCES bundle(id) ON DELETE CASCADE,
  product_id      UUID NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  PRIMARY KEY (bundle_id, product_id)
);

CREATE TABLE discount (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name            TEXT NOT NULL,
  description     TEXT,
  discount_type   TEXT NOT NULL,
  value           NUMERIC(10,2) NOT NULL,
  max_months      INT,
  is_active       BOOLEAN DEFAULT true,

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE fee (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name            TEXT NOT NULL,
  description     TEXT,
  fee_type        TEXT NOT NULL,
  amount_cents    BIGINT NOT NULL,
  is_taxable      BOOLEAN DEFAULT true,
  is_active       BOOLEAN DEFAULT true,

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- Subscriptions
-- ============================================================================

CREATE TABLE subscription (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id      UUID NOT NULL REFERENCES account(id),
  product_id      UUID NOT NULL REFERENCES product(id),
  service_location_id UUID REFERENCES service_location(id),
  bundle_id       UUID REFERENCES bundle(id),

  status          subscription_status NOT NULL DEFAULT 'pending',

  override_price_cents BIGINT,

  started_at      TIMESTAMPTZ,
  cancelled_at    TIMESTAMPTZ,

  discount_id     UUID REFERENCES discount(id),
  discount_months_used INT DEFAULT 0,

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_subscription_source ON subscription (source_system, source_id)
  WHERE source_system IS NOT NULL;
CREATE INDEX idx_subscription_account ON subscription (account_id);
CREATE INDEX idx_subscription_status ON subscription (status);

-- ============================================================================
-- Payment Methods
-- ============================================================================

CREATE TABLE payment_method (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id      UUID NOT NULL REFERENCES account(id),

  method_type     payment_method_type NOT NULL,
  is_default      BOOLEAN DEFAULT false,

  processor       TEXT,
  token           TEXT,
  last_four       TEXT,
  expiry_month    INT,
  expiry_year     INT,

  is_active       BOOLEAN DEFAULT true,

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_payment_method_account ON payment_method (account_id);

-- ============================================================================
-- Invoices
-- ============================================================================

CREATE TABLE invoice (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id      UUID NOT NULL REFERENCES account(id),
  invoice_number  TEXT UNIQUE NOT NULL,

  status          invoice_status NOT NULL DEFAULT 'draft',

  period_start    DATE NOT NULL,
  period_end      DATE NOT NULL,
  due_date        DATE NOT NULL,
  issued_at       TIMESTAMPTZ,

  subtotal_cents  BIGINT NOT NULL DEFAULT 0,
  tax_cents       BIGINT NOT NULL DEFAULT 0,
  total_cents     BIGINT NOT NULL DEFAULT 0,
  balance_cents   BIGINT NOT NULL DEFAULT 0,

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_invoice_source ON invoice (source_system, source_id)
  WHERE source_system IS NOT NULL;
CREATE INDEX idx_invoice_account ON invoice (account_id);
CREATE INDEX idx_invoice_status ON invoice (status);
CREATE INDEX idx_invoice_due_date ON invoice (due_date);

-- ============================================================================
-- Invoice Line Items
-- ============================================================================

CREATE TABLE invoice_line (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  invoice_id      UUID NOT NULL REFERENCES invoice(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES subscription(id),
  product_id      UUID REFERENCES product(id),
  fee_id          UUID REFERENCES fee(id),

  description     TEXT NOT NULL,
  quantity        NUMERIC(10,4) NOT NULL DEFAULT 1,
  unit_price_cents BIGINT NOT NULL,
  total_cents     BIGINT NOT NULL,

  is_prorated     BOOLEAN DEFAULT false,
  proration_start DATE,
  proration_end   DATE,

  sort_order      INT DEFAULT 0,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_invoice_line_invoice ON invoice_line (invoice_id);

-- ============================================================================
-- Transactions
-- ============================================================================

CREATE TABLE transaction (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id      UUID NOT NULL REFERENCES account(id),
  invoice_id      UUID REFERENCES invoice(id),
  payment_method_id UUID REFERENCES payment_method(id),

  status          payment_status NOT NULL DEFAULT 'pending',
  amount_cents    BIGINT NOT NULL,
  currency        TEXT NOT NULL DEFAULT 'USD',

  processor       TEXT,
  processor_txn_id TEXT,
  idempotency_key TEXT UNIQUE,

  failure_reason  TEXT,
  retry_count     INT DEFAULT 0,

  txn_type        TEXT NOT NULL DEFAULT 'payment',

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_transaction_source ON transaction (source_system, source_id)
  WHERE source_system IS NOT NULL;
CREATE INDEX idx_transaction_account ON transaction (account_id);
CREATE INDEX idx_transaction_invoice ON transaction (invoice_id);
CREATE INDEX idx_transaction_status ON transaction (status);

-- ============================================================================
-- Notes
-- ============================================================================

CREATE TABLE note (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id      UUID NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  author          TEXT,
  body            TEXT NOT NULL,
  is_pinned       BOOLEAN DEFAULT false,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_note_account ON note (account_id);

-- ============================================================================
-- Communications (unified outbound log)
-- ============================================================================

CREATE TABLE communication (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id      UUID NOT NULL REFERENCES account(id),

  channel         communication_channel NOT NULL,
  direction       TEXT NOT NULL DEFAULT 'outbound',
  subject         TEXT,
  body            TEXT,
  recipient       TEXT,

  invoice_id      UUID REFERENCES invoice(id),

  sent_at         TIMESTAMPTZ,
  status          TEXT DEFAULT 'sent',

  source_system   TEXT,
  source_id       TEXT,
  imported_at     TIMESTAMPTZ,
  last_synced_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_communication_account ON communication (account_id);

-- ============================================================================
-- Activity Log (audit trail)
-- ============================================================================

CREATE TABLE activity (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id      UUID REFERENCES account(id),

  actor           TEXT,
  action          TEXT NOT NULL,
  entity_type     TEXT NOT NULL,
  entity_id       UUID,

  details         JSONB,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_activity_account ON activity (account_id);
CREATE INDEX idx_activity_entity ON activity (entity_type, entity_id);
CREATE INDEX idx_activity_created ON activity (created_at);

-- ============================================================================
-- Updated-at trigger
-- ============================================================================

CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT table_name FROM information_schema.columns
    WHERE column_name = 'updated_at'
      AND table_schema = 'public'
      AND table_name NOT IN ('activity', 'communication', 'invoice_line')
  LOOP
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION update_updated_at()',
      tbl, tbl
    );
  END LOOP;
END;
$$;

COMMIT;
