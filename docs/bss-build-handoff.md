# Conduit — BSS Build Handoff

Context document for continuing development of a custom BSS for an ISP. Read this first, then read the referenced files as needed.

**Last updated:** 2026-05-13

---

## 1. What this is

Custom BSS ("Conduit") for an ISP, replacing Gaiia (current SaaS OSS/BSS). Built from scratch — no code or schema copying from Gaiia, only data import (legal access to Snowflake export). Conduit grows module by module while a polling diff pod keeps data in sync during transition. Goal is accelerated cutover, not indefinite parallel operation.

---

## 2. Stack

| Layer | Tech |
|-------|------|
| Database | Postgres 16 + PostGIS, single instance, two databases (`conduit` + `temporal`) |
| API | TypeScript / Fastify (port 3000), separate webhook server on port 3001 |
| Workers | Python / Temporal SDK |
| Workflow engine | Temporal (MIT, self-hosted) |
| Payments | Stripe (PaymentIntents, idempotency keys, webhook-driven) |
| Frontend | React (not started — Next.js vs Vite+Router TBD) |
| Infra | Docker Compose locally, AWS ECS/EKS for prod |
| Monorepo | `api/` (npm), `web/` (npm), `workers/` (pip), `db/` (SQL migrations) |

---

## 3. Repo layout

```
api/
  src/
    index.ts                  — Fastify entrypoint, registers all route plugins
    routes/
      health.ts               — GET /health
      accounts.ts             — CRUD accounts
      products.ts             — CRUD products + categories
      subscriptions.ts        — CRUD subscriptions
      invoices.ts             — List, detail, generate, finalize, charge
      payment-methods.ts      — Stripe payment method management
      billing.ts              — Billing cycle: trigger, schedule, list/get runs
      webhooks.ts             — Stripe webhook handler (payment_intent.succeeded/failed, charge.refunded)
    services/
      stripe.ts               — Stripe SDK wrapper (chargeInvoice, etc.)
  Dockerfile
  package.json
  tsconfig.json

workers/
  src/
    worker.py                 — Temporal worker entrypoint, registers all workflows + activities
    workflows/
      hello.py                — Hello world (smoke test)
      gaiia_sync.py           — Polling diff sync from Gaiia API
      billing_cycle.py        — BillingCycleWorkflow: daily billing engine
    activities/
      greet.py                — Hello world activities
      gaiia_sync_activities.py — Fetch, diff, upsert for accounts/products/subscriptions
      billing_activities.py   — 6 billing activities (create_run, find_accounts, generate_invoice, charge, record_result, complete_run)
  Dockerfile
  requirements.txt

db/
  init/
    00-create-databases.sql   — Creates conduit + temporal databases
  migrations/
    001_billing_spine.sql     — Core schema: 18 tables, enums, indexes
    002_stripe_integration.sql — stripe_customer_id, payment_method, transaction columns
    003_sync_checkpoint.sql   — sync_checkpoint table for diff pod
    004_billing_cycle_prep.sql — subscription.quantity, invoice.paid_at, invoice_number_seq, billing_run table

docs/
  build-plan.md               — Phase-by-phase roadmap with progress markers
  billing-cycle-workflow.md   — Build log for the billing cycle (what was built, bugs fixed, files changed)
  bss-build-handoff.md        — THIS FILE

docker-compose.yml            — 5 services: db, temporal, temporal-ui, api, worker
.env.example                  — STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
.github/workflows/ci.yml     — Typecheck + lint (TS), ruff + mypy (Python), Docker build
```

---

## 4. What's built and working

### Phase 1 — Foundation ✓

- Docker Compose stack: Postgres + Temporal + API + Worker all come up with `docker compose up`
- Schema: 18-table billing spine with enums, import tracking columns, PostGIS
- Hello-world Temporal workflow validates the split-SDK approach

### Phase 2 — Data Pipeline + Billing Core (current)

**Done:**

- **Products catalog API** — CRUD for products, categories ✓
- **Subscription management** — create, modify, cancel at service locations ✓
- **Invoice routes** — list, detail, generate (with invoice_number via sequence), finalize (draft → issued), charge via Stripe ✓
- **Stripe integration** — customer management, payment method collection, charge with idempotency keys, webhook handler for succeeded/failed/refunded ✓
- **Payment method management** — tokenized via Stripe, no raw card storage ✓
- **Gaiia sync workflow** — scaffolded with activities + checkpoint tracking ✓
- **Billing cycle workflow** ✓ (2026-05-13)
  - `BillingCycleWorkflow` runs daily, processes accounts by billing_day cohort (1-28)
  - 6 activities: create_billing_run, find_billable_accounts, generate_invoice, charge_invoice, record_payment_result, complete_billing_run
  - Idempotent end-to-end: billing_run unique index, invoice dedup by account+period, Stripe idempotency keys
  - Failure-isolated: each account charged independently
  - Discount logic: percentage or fixed_amount with max_months tracking
  - Invoice numbering: INV-YYYYMM-NNNNNN via Postgres sequence
  - API routes: POST /billing/run (manual trigger), POST /billing/schedule, GET /billing/runs, GET /billing/runs/:id

**Not done yet in Phase 2:**

- One-time bulk load from Snowflake (manual process, then cut Snowflake)
- Real Gaiia API client in sync activities (currently scaffolded with TODO placeholders)
- Integration testing of billing cycle with Docker Compose + test Stripe keys

---

## 5. Key design decisions

- **All money is integer cents (BIGINT).** No floats anywhere. Stripe handles decimals.
- **Idempotency everywhere.** Stripe uses `conduit-invoice-{id}` keys. DB uses `ON CONFLICT (idempotency_key) DO NOTHING`. billing_run has unique index on `(run_date, billing_day) WHERE status != 'failed'`.
- **Temporal determinism.** Workflows use `workflow.now()`, never `date.today()` or `random()`. All side effects (DB, Stripe) live in activities only.
- **Webhook handler runs on separate Fastify instance** (PORT+1) because Stripe needs raw body for signature verification, which conflicts with the JSON parser on the main app.
- **Invoice status enum:** `draft`, `issued`, `paid`, `overdue`, `void`. Not `sent`, not `failed` — those don't exist.
- **Transaction table** uses `txn_type` (not `type`), `processor_txn_id` (not `reference`), requires `account_id` (NOT NULL), and has `idempotency_key` with unique constraint.

---

## 6. What to build next

Priority order — each builds on the last:

### 6a. Integration test the billing cycle

- `docker compose up`, run migration 004, create test account with Stripe test customer, trigger billing run via API
- Verify: invoice created, Stripe charge attempted, transaction recorded, billing_run stats correct
- Test failure path: use Stripe test card that declines, verify invoice goes to `overdue`

### 6b. Dunning workflow (Phase 3)

Long-running Temporal workflow triggered when a payment fails. Uses `continueAsNew` for history management.

```
Payment fails → dunning starts
  Day 5: payment reminder email
  Day 15: formal notice
  Day 30: suspend service via Calix API
  Day 60: cancel account
```

The webhook handler already has a `TODO: trigger dunning workflow via Temporal signal` placeholder.

### 6c. Proration logic (Phase 3)

Mid-cycle subscription changes need prorated line items in `generate_invoice`. The activity has a `TODO: tax calculation hook (Phase 3)` marker.

### 6d. Tax calculation hooks (Phase 3)

`generate_invoice` activity currently sets `tax_cents = 0`. Need to plug in a tax calculation provider.

### 6e. Admin UI (Phase 4)

React frontend: account search, subscription management, invoice history, workflow status dashboard.

### 6f. Account provisioning workflow (Phase 4)

Order → create account → assign location → Calix activation → confirm → welcome email. Uses Temporal signals for external confirmation steps.

---

## 7. Constraints

- **No CPNI / customer PII** in conversations. Structural notes only.
- **No Gaiia code or schema copying.** Own schema designed from operational requirements.
- **Data import is OK.** Legal access to Snowflake export.
- **Transition model:** Polling diff pod syncs data during transition. Cut over ASAP.

---

## 8. Temporal pitfalls

- **Workflow determinism:** No `Date.now()`, no `Math.random()`, no direct API calls in workflows. Use `workflow.now()`, push side effects into activities.
- **Activity idempotency:** Activities can be retried. Use idempotency keys with Stripe APIs, check-then-act in DB.
- **History size limits:** ~50K events / ~50MB per workflow. Use `continueAsNew` for long-lived workflows (dunning).
- **Don't store business state only in workflows.** "All delinquent accounts" is a DB query, not iterating running workflows.

---

## 9. File-specific notes for future changes

| File | Watch out for |
|------|--------------|
| `api/src/routes/webhooks.ts` | Must use `txn_type`, `processor_txn_id`, `account_id`, `idempotency_key`. All fixed in commit `64bf6cb`. |
| `api/src/routes/invoices.ts` | Finalize sets `'issued'` not `'sent'`. Charge failure sets `'overdue'` not `'failed'`. Invoice generation includes `invoice_number` and `balance_cents`. |
| `workers/src/activities/billing_activities.py` | Uses `psycopg` (async), `httpx` for Stripe (not the TS Stripe SDK). All money in integer cents. |
| `workers/src/workflows/billing_cycle.py` | Uses `workflow.now().date()` for determinism. Period calculation: billing_day N → prior month's Nth to this month's Nth. |
| `db/migrations/004_billing_cycle_prep.sql` | billing_run unique index is partial: `WHERE status != 'failed'` so failed runs can be retried. |

---

## 10. Progress checklist

- [x] Split SDK approach (Python workers, TypeScript API)
- [x] Docker Compose with Postgres-backed Temporal
- [x] Billing-spine schema (18 tables, import tracking columns)
- [x] Stripe integration (service layer, webhook handler, payment methods)
- [x] Billing-spine API routes (products, subscriptions, invoices, payment methods)
- [x] Gaiia sync workflow scaffolded (activities + checkpoint tracking)
- [x] Billing cycle Temporal workflow (generate → charge → record, idempotent, audited)
- [x] Billing cycle API routes (trigger, schedule, list/get runs)
- [x] Bug fixes: webhook SQL, invoice enums, invoice_number, transaction recording
- [ ] Integration test billing cycle with Docker Compose + test Stripe keys
- [ ] One-time bulk load from Snowflake share
- [ ] Real Gaiia API client (pending endpoint confirmation)
- [ ] Dunning workflow (Phase 3)
- [ ] Proration logic (Phase 3)
- [ ] Tax calculation hooks (Phase 3)
- [ ] Admin UI — React (Phase 4)
- [ ] Account provisioning workflow (Phase 4)
- [ ] Deploy to AWS ECS/EKS (Phase 5)
