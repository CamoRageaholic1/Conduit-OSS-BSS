# Conduit — BSS Build Handoff

Context document for building a custom BSS for an ISP. Covers the Gaiia feature inventory, target data model, tech decisions, and implementation roadmap.

---

## 1. Background

Technical/infrastructure role at an ISP. Building a custom BSS taking inspiration from Gaiia (current OSS/BSS SaaS), but designed from scratch — no code or schema copying.

Tags: AWS, Containers, Node/Python, React, Stripe

---

## 2. Constraints

- **Data import is OK.** Legal access to Snowflake export of tenant data from Gaiia. One-time ETL into own BSS is fine.
- **Schema/code copying is not OK.** Gaiia ToS/MSA prohibits reverse engineering. Own schema designed from operational requirements.
- **No CPNI / customer PII** retained in Claude conversations. Structural notes only.
- **Transition model:** Conduit grows module by module. Polling diff pod keeps data in sync during transition. Goal is accelerated cutover to Conduit as primary system of record, not indefinite parallel operation.
- **No ongoing Snowflake.** One-time bulk load for initial data, then Snowflake is cut to eliminate compute costs. Ongoing sync uses polling diff pod against Gaiia's REST API.

---

## 3. Gaiia feature inventory

Structural observations from walking through Gaiia's UI — not data, just architecture patterns worth learning from.

### Top-level information architecture

Dashboard, Accounts, Addresses, Properties, Orders, Inventory, Network, Products, Tickets, Workflows, Workforce, Analytics, Billing

Several of these are both workspace-level browse surfaces and tabs inside an account.

### Account entity

Status is a real state machine, not just a flag:

```
Lead → Pending-LOA → Pending-LOP → Pending-Cus → Pending-Inst → Pending → Active
```

- Type enum: Residential, Small Business, Enterprise — different billing rules per type
- Customers can have multiple accounts (one family: Main House + Guest House). Need `customer ↔ account` one-to-many or relationship table
- Some accounts link to a Property (MDU/multi-unit support)
- Detail tabs: Overview, Workflows, Billing, Equipment, Tickets, Work Orders, Documents, Communications, Network
- Right-side panel: Notes, Contact, Activities (standard CRM pattern)
- Label/flag system pins compliance reminders to accounts — useful for CPNI flags, VIPs, DNC, payment plans

### Tickets vs Work Orders

**Tickets** — Reactive, customer-reported. Similar state machine but different entry points and SLAs.

**Work Orders** — Proactive/scheduled (installs, speed changes, construction). Keyed on service address, not just account. Geocoded with map view.

### Workforce module

- Sub-IA: Schedules, Work Orders, Technicians, Teams, Service Planning, Settings
- Dispatch has live tech GPS tracking on a map (mobile app phones home)
- Transit states: `En route`, etc.
- Shift progress: `6.5/10.5h` — planned vs actual hours tracked

### Technician entity

- Contact info, employment status (FT/PT/Contractor)
- Languages spoken — for customer matching
- Work types — tagged skill matrix (Construction Survey, Trouble-Voice, Installation-Data, Battery Install, etc.)
- Coverage areas — many-to-many geographic zones
- Base location — single home/depot address, mapped
- Google Calendar OAuth — tech availability reconciles with personal calendar
- Shifts are recurring patterns with per-day overrides

### Products catalog

- Sub-objects as separate entities: Discounts, Fees, Bundles, Settings
- Categories are a flexible taxonomy — needs `product_category` table, not hardcoded enum
- Products have geographic coverage scoping
- Products restricted by account type

### Workflows engine

Most copy-worthy idea from Gaiia. A general-purpose automation engine embedded in the BSS — essentially embedded n8n/Zapier/Temporal. A serious competitive BSS needs a real workflow engine.

- Workflows have: name, tags, trigger type (Manual / Event / Scheduled), execution count, edit history
- Integration calls: Calix Cloud HTTP requests, service definitions
- Lifecycle actions: Calix CMS activation/suspension/reactivation/cancellation, VoIP
- Bulk ops: Remove phone numbers in range
- Monitoring: Get network monitoring data (5,070+ scheduled runs)

### Other modules

- **Communications:** Unified outbound log (email, invoices, work orders). One `communication` table with type/channel columns.
- **Network:** Per-account device inventory, IP assignments, technical data.

---

## 4. Target data model

| Entity | Purpose |
|--------|--------|
| `account` | Status state machine, type, links to addresses, contacts, labels |
| `contact` / `subscriber` | People on an account |
| `address` / `service_location` | Geocoded service addresses |
| `property` | Multi-unit container above addresses (MDU) |
| `product`, `product_category` | What we sell, flexible taxonomy |
| `bundle`, `discount`, `fee` | Product modifiers as separate entities |
| `subscription` | Account + product instance at a service_location |
| `invoice`, `invoice_line` | Billing documents and line items |
| `payment`, `payment_method`, `transaction` | Payment processing and history (Stripe-backed) |
| `ticket` | Reactive support (customer-reported) |
| `work_order` | Scheduled ops (installs, changes) |
| `technician`, `team`, `shift` | Workforce entities |
| `coverage_area`, `work_type` | Geographic zones and skill matrix |
| `equipment` / `device` | CPE, IP assignments |
| `note`, `activity`, `communication` | CRM and outbound log |
| `document`, `label` | Attachments and compliance flags |
| `workflow_definition`, `workflow_run` | If/when customer-facing workflows built on Temporal |
| `sync_checkpoint` | Tracks polling diff pod state per entity type |

**Required on every imported row:** `source_system='gaiia'`, `source_id`, `imported_at`, `last_synced_at`. Non-negotiable for re-sync, reconciliation, and eventual cutover.

---

## 5. MVP scope

**Spine first.** Accounts + Service Locations + Subscriptions, Products catalog, Billing (invoices, payments via Stripe). Those three = a working billing system = irreducible BSS core.

---

## 6. Tech decisions

### Database

- **Postgres 16 + PostGIS** for BSS transactional store.
- **Single Postgres instance**, two databases: `conduit` (business data) + `temporal` (workflow state). Simpler ops, no reason to separate instances.
- No ongoing Snowflake dependency. One-time bulk load for initial data migration, then cut Snowflake to eliminate compute costs.

### Payment processor: Stripe

- Already the ISP's payment processor — no new vendor relationship needed.
- Stripe SDK for customer management, PaymentIntents with idempotency keys, webhook-driven status updates.
- Payment methods collected via Stripe.js on the frontend, attached to Stripe customers linked to Conduit accounts.
- All money stored as integer cents (BIGINT) in Conduit — Stripe handles the decimals.

### Data sync: Polling diff pod

- **Initial load:** One-time bulk import from Snowflake share into Conduit Postgres.
- **Ongoing sync:** Temporal scheduled workflow (every 15 minutes) polls Gaiia's REST API for changes since last sync checkpoint.
- Diffs against current Conduit state, upserts only deltas.
- Checkpoint tracking in `sync_checkpoint` table with JSONB details for reconciliation.
- Idempotent: safe to re-run, keyed on `(source_system, source_id)`.
- **Goal:** Accelerated cutover. This pod is a transition mechanism, not a permanent architecture.

### Workflow engine: Temporal (MIT)

**Why Temporal:**

- True open source (MIT), no license-change risk
- Production-grade durable execution (Stripe, Snap, Coinbase, DoorDash)
- Code-first (TypeScript or Python SDK), workflows survive worker crashes
- Built-in scheduling replaces cron
- Signals/queries for external interaction with running workflows

**Tradeoffs accepted:**

- No visual workflow builder (v2+ concern)
- Heavier ops than n8n (manageable with existing ECS/EKS skills)

### Architecture

- **Split stack:** Python workers (Temporal SDK), TypeScript API (Fastify)
- **Temporal Server** — self-hosted via Helm on EKS, Postgres on RDS
- **BSS API** — Fastify, owns BSS Postgres, starts workflows via Temporal client. Separate webhook server on PORT+1 for Stripe raw body parsing.
- **Workers** — Python, separate ECS/EKS services, host workflow + activity code, scale independently
- Task queues split by concern when load justifies
- **Monorepo:** npm workspaces (`api/`, `web/`) + `workers/` + `db/`

---

## 7. First workflows to build

1. **Gaiia → Postgres polling diff sync** (scheduled, 15-min) — Low-stakes, exercises full Temporal setup, delivers immediate value. ✓ SCAFFOLDED
2. **Billing cycle** — Generate invoice → charge via Stripe → webhook confirms → record transaction. ✓ API ROUTES BUILT
3. **Account provisioning** — Order → create account → assign location → Calix activation → confirm → welcome email.
4. **Dunning** — Long-running: day 5 reminder, day 15 notice, day 30 suspend via Calix, day 60 cancel.
5. **Work order lifecycle** — Signals from tech mobile app drive state transitions.

---

## 8. Temporal pitfalls

- **Workflow determinism:** No `Date.now()`, no `Math.random()`, no direct API calls. Use SDK equivalents; push side effects into activities.
- **Activity idempotency:** Activities can be retried. Use idempotency keys with Stripe APIs, check-then-act in DB.
- **Workflow versioning:** Read versioning docs before long-running workflows hit prod. Use `getVersion` / patched APIs.
- **History size limits:** ~50K events / ~50MB per workflow. Use `continueAsNew` for long-lived workflows.
- **Don't store business state only in workflows:** "All delinquent accounts" is a DB query, not iterating running dunning workflows. Workflows orchestrate; DB stores.

---

## 9. Data migration approach

- **Phase A — Bulk load (one-time):** Pull from Snowflake share into staging tables, transform to Conduit schema, upsert into real tables. Then cut Snowflake.
- **Phase B — Polling diff (ongoing during transition):** Temporal workflow polls Gaiia REST API every 15 minutes, fetches records modified since last checkpoint, diffs and upserts.
- **Phase C — Cutover:** Once Conduit is validated as primary SoR, shut down the polling diff pod. Gaiia decommissioned.

Upserts keyed on `(source_system, source_id)` — idempotent, safe to re-run. Sync checkpoint table tracks last successful sync per entity type with JSONB details.

---

## 10. Progress checklist

- [x] Pick SDK language — split stack (Python workers, TypeScript API)
- [x] Stand up Temporal locally with `temporal server start-dev`
- [x] Move to Docker Compose with Postgres-backed Temporal
- [x] Design the billing-spine schema (18 tables, import tracking columns)
- [x] Consolidate to single Postgres instance (two databases on one server)
- [x] Stripe integration — service layer, webhook handler, payment method routes
- [x] Billing-spine API routes — products, subscriptions, invoices, payment methods
- [x] Scaffold polling diff pod — Gaiia sync workflow + activities + checkpoint tracking
- [ ] One-time bulk load from Snowflake share
- [ ] Implement real Gaiia API client (pending endpoint confirmation)
- [ ] Deploy Temporal server to EKS via Helm, Postgres on RDS
- [ ] Build admin UI (React)
- [ ] Decide on workflow-authoring story for end users (deferred)
