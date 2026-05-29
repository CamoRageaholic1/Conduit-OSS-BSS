# Conduit — Build Plan

Custom BSS for ISP operations. Coexists with Gaiia during transition, goal is accelerated cutover to Conduit as primary system of record.

**Stack:** Postgres 16 + PostGIS | Temporal | TypeScript API (Fastify) | Python Workers | React | Stripe | AWS ECS/EKS

---

## Phase 1 — Foundation (Weeks 1–3) ✓

*Local dev environment running, schema designed, first workflow executing.*

- Stand up Temporal locally with `temporal server start-dev`
- Run a hello-world workflow to validate the split SDK approach (Python workers, TS API)
- Move to Docker Compose with Postgres-backed Temporal
- Single Postgres instance, two databases: `conduit` (business data) + `temporal` (workflow state)
- Scaffold the monorepo and CI pipeline
- Design and migrate the billing-spine schema:
  - `account` — status state machine, type enum, labels
  - `contact` — people on an account
  - `service_location` — geocoded addresses
  - `property` — MDU container above addresses
  - `product`, `product_category`, `bundle`, `discount`, `fee`
  - `subscription` — account + product at a service_location
  - `invoice`, `invoice_line`, `payment`, `payment_method`, `transaction`
- Add import tracking columns: `source_system`, `source_id`, `imported_at`, `last_synced_at`

**Exit criteria:** `docker compose up` brings up Temporal + Postgres, hello-world workflow completes, schema migrated. ✓

---

## Phase 2 — Data Pipeline + Billing Core (Weeks 4–8) ← CURRENT

*Live data flowing from Gaiia into Conduit, billing spine operational with Stripe.*

### Data sync

- One-time bulk load from Snowflake share (manual, then cut Snowflake entirely — no ongoing compute costs)
- Polling diff pod: Temporal workflow on 15-minute schedule polls Gaiia REST API for changes since last sync
- Diff against Conduit Postgres, upsert only deltas
- Sync checkpoint tracking in `sync_checkpoint` table for reconciliation
- Upserts keyed on `(source_system, source_id)` — idempotent, safe to re-run

### Billing spine

- Products catalog API: CRUD for products, categories (bundles, discounts, fees are Phase 3 polish) ✓
- Subscription management: create, modify, cancel at service locations ✓
- Invoice generation workflow: per-subscription line items, DB transaction for atomicity ✓
- Stripe integration: ✓
  - Customer management linked to Conduit accounts via `stripe_customer_id`
  - Payment method collection via Stripe.js frontend → attach to customer
  - Charge invoices with idempotency keys (`conduit-invoice-{id}`)
  - Webhook handler: `payment_intent.succeeded/failed`, `charge.refunded`
- Payment method management (tokenized via Stripe, no raw card storage) ✓
- **Billing cycle Temporal workflow** ✓ (2026-05-13)
  - `BillingCycleWorkflow`: scheduled daily, processes billing_day cohorts
  - 6 activities: create_billing_run, find_billable_accounts, generate_invoice, charge_invoice, record_payment_result, complete_billing_run
  - Idempotent end-to-end, failure-isolated per account, audited via billing_run table
  - API routes: trigger manually, create schedule, list/get runs
  - Migration 004: subscription.quantity, invoice.paid_at, invoice_number_seq, billing_run table

**Exit criteria:** Accounts, products, and subscriptions syncing on a schedule. Can generate an invoice, charge via Stripe, and record the result. Webhook-driven status updates working.

---

## Phase 3 — Billing Polish + Cutover Prep (Weeks 9–12)

*Production-quality billing: proration, tax, dunning. Begin redirecting reads from Gaiia to Conduit.*

- Product coverage: geographic scoping via `product ↔ coverage_area`
- Product restrictions by account type (Residential, Small Business, Enterprise)
- Proration logic for mid-cycle subscription changes
- Tax calculation hooks
- Dunning workflow (long-running, uses `continueAsNew`):
  - Day 5: payment reminder
  - Day 15: formal notice
  - Day 30: suspend service via Calix
  - Day 60: cancel account
- Reconciliation tooling: row count checks, drift detection between Gaiia and Conduit
- Begin redirecting billing reads from Gaiia → Conduit for internal users

**Exit criteria:** Billing cycle handles edge cases (proration, tax). Dunning workflow survives worker restarts. Reconciliation shows zero drift on core entities.

---

## Phase 4 — Operations + Admin UI (Weeks 13–16)

*Automate account lifecycle and build the admin interface.*

- Account provisioning workflow:
  - Order → create account → assign location → Calix activation → confirm → welcome email
  - Temporal signals for external confirmation steps
- Basic admin UI (React):
  - Account search and detail view
  - Subscription management
  - Invoice history and payment status
  - Workflow status dashboard
- Communications log: unified outbound tracking (email, invoices, work orders)

**Exit criteria:** Can provision a new account end-to-end. Admin UI shows account → subscription → invoice drill-down.

---

## Phase 5 — Production (Weeks 17–20)

*Running in AWS, monitored, ready for real traffic. Conduit becomes primary SoR.*

- Deploy Temporal server to EKS via official Helm chart
- Postgres on RDS (single instance, two databases — same pattern as local dev)
- Workers as separate ECS/EKS services, scaled independently
- Task queues split by concern: `billing`, `provisioning`, `sync`
- Monitoring and alerting:
  - Temporal metrics → CloudWatch / Grafana
  - Workflow failure alerts
  - Sync drift alerts
- Workflow versioning strategy (`getVersion` / patched APIs)
- Load test the billing cycle at production scale
- Final cutover: Conduit becomes primary system of record, Gaiia decommissioned

**Exit criteria:** Temporal cluster stable on EKS. Billing cycle runs at production scale. Monitoring catches failures within 5 minutes. Gaiia sync pod can be shut down.

---

## Resolved decisions

- SDK: Split stack — Python workers (Temporal), TypeScript API (Fastify)
- Monorepo with npm workspaces (`api/`, `web/`) + `workers/` + `db/`
- Docker Compose for local dev (5 services: db, temporal, temporal-admin, api, worker)
- GitHub CI: typecheck + lint (TS), ruff + mypy (Python), Docker build
- Single Postgres instance for both Conduit and Temporal databases
- Stripe for payment processing (already in use as ISP's processor)
- No ongoing Snowflake — one-time bulk load, then polling diff pod against Gaiia API
- Polling diff pod architecture: Temporal scheduled workflow, 15-min cadence, checkpoint-based incremental sync
- Accelerated cutover: goal is Conduit as primary SoR, not indefinite parallel operation

## Open decisions

- Frontend: Next.js vs Vite + React Router
- Calix API integration details for provisioning/suspension
- Tax calculation provider

## Out of scope

- Tickets and work orders (add after billing spine works)
- Workforce/dispatch module
- Visual workflow builder (v2+)
- Multi-tenant SaaS (internal tool for one ISP)
- Copying any Gaiia schema, code, or frontend
