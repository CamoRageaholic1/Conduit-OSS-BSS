# Billing Cycle Workflow — Build Log

**Date:** 2026-05-13  
**Phase:** 2 (Data Pipeline + Billing Core)  
**Status:** Implementation complete, ready for integration testing

---

## What was built

### Temporal Workflow: `BillingCycleWorkflow`

A scheduled Temporal workflow that runs the full billing cycle for a cohort of accounts grouped by `billing_day` (1–28). Designed to run daily at 6am via Temporal schedule.

**Flow:**

```
Create billing_run record (idempotency guard)
  → Find active accounts where billing_day = N
    → For each account:
      → Generate invoice from active subscriptions
      → Apply discounts (percentage or fixed, with month limits)
      → Charge via Stripe PaymentIntents (idempotent)
      → Record transaction (success → paid, failure → overdue)
  → Finalize billing_run with aggregate stats
```

**Key properties:**

- **Idempotent end-to-end.** The `billing_run` table has a unique index on `(run_date, billing_day)` so the same cohort can't be double-billed. Invoice generation checks for existing invoices for the same account + period. Stripe charges use idempotency keys (`conduit-invoice-{id}`).
- **Failure-isolated.** Each account is charged independently. One card decline doesn't stop the batch.
- **Auditable.** Every run is tracked in `billing_run` with counts, totals, and status. Every payment attempt is recorded in `transaction`.

### Activities (Python)

| Activity | Purpose |
|----------|---------|
| `create_billing_run` | Creates audit record, guards against double-runs |
| `find_billable_accounts` | Queries accounts by billing_day + active status + has Stripe customer |
| `generate_invoice` | Creates invoice + line items from active subscriptions with discount logic |
| `charge_invoice` | Hits Stripe PaymentIntents API with idempotency key |
| `record_payment_result` | Writes transaction, updates invoice status |
| `complete_billing_run` | Finalizes run record with aggregate stats |

### API Routes (TypeScript)

| Route | Purpose |
|-------|---------|
| `POST /api/v1/billing/run` | Trigger billing cycle manually for a specific billing_day |
| `POST /api/v1/billing/schedule` | Create/update the Temporal schedule for daily billing |
| `GET  /api/v1/billing/runs` | List billing run history |
| `GET  /api/v1/billing/runs/:id` | Get single billing run with stats |

### Schema: Migration 004

- `subscription.quantity` — was missing, referenced by invoice generation
- `invoice.paid_at` — timestamp for payment confirmation
- `invoice_number_seq` — sequence for generating `INV-YYYYMM-NNNNNN` numbers
- `billing_run` table — tracks each billing cycle execution

---

## Bug fixes shipped alongside

1. **Webhook handler SQL** — was using `type` (doesn't exist) instead of `txn_type`, missing `account_id` (NOT NULL), missing `processor_txn_id`. All three fixed.
2. **Invoice charge route** — was setting `status = 'failed'` (not in enum). Fixed to `'overdue'`. Added transaction recording. Added `balance_cents` update.
3. **Invoice finalize route** — was setting `status = 'sent'` (not in enum). Fixed to `'issued'`.
4. **Invoice generation route** — was missing `invoice_number` generation. Added sequence-based numbering.
5. **Refund webhook** — now properly looks up `account_id` from the original payment transaction.

---

## Files changed/created

```
NEW   db/migrations/004_billing_cycle_prep.sql
NEW   workers/src/workflows/billing_cycle.py
NEW   workers/src/activities/billing_activities.py
NEW   api/src/routes/billing.ts
MOD   workers/src/worker.py                    — registered new workflow + activities
MOD   api/src/index.ts                         — registered billing routes
MOD   api/src/routes/webhooks.ts               — fixed SQL to match schema
MOD   api/src/routes/invoices.ts               — fixed enums, added invoice_number, transaction recording
```

---

## Next steps

- Integration test with Docker Compose stack + test Stripe keys
- Wire up dunning workflow (triggered on payment failure — `TODO` in webhook handler)
- Tax calculation hooks in `generate_invoice` activity (Phase 3)
- Proration logic for mid-cycle subscription changes (Phase 3)
