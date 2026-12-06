<p align="center">
  <img src="docs/brand/banner.svg" alt="Conduit: the business support system for a fiber ISP" width="100%">
</p>

<p align="center">
  <b>Built by an ISP operator, for ISP operators.</b><br>
  Subscribers, billing, tickets, outages, dispatch and provisioning in one system you can read, run and change.
</p>

<p align="center">
  <a href="https://github.com/CamoRageaholic1/Conduit-OSS-BSS/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/CamoRageaholic1/Conduit-OSS-BSS/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="TypeScript" src="https://img.shields.io/badge/API-Fastify%205%20%2B%20TypeScript-0B1220?logo=fastify&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/Console-React%2019-0B1220?logo=react&logoColor=38BDF8">
  <img alt="Temporal" src="https://img.shields.io/badge/Workflows-Temporal%20%2B%20Python-0B1220?logo=temporal&logoColor=white">
  <img alt="PostgreSQL and PostGIS" src="https://img.shields.io/badge/Data-PostgreSQL%2016%20%2B%20PostGIS-0B1220?logo=postgresql&logoColor=white">
  <img alt="Stripe" src="https://img.shields.io/badge/Payments-Stripe-0B1220?logo=stripe&logoColor=white">
  <img alt="License: proprietary" src="https://img.shields.io/badge/license-proprietary-555">
</p>

<p align="center">
  <a href="#what-it-does">What it does</a> ·
  <a href="#a-tour">A tour</a> ·
  <a href="#how-it-is-built">How it is built</a> ·
  <a href="#what-is-real-and-what-is-not">Status</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#security">Security</a>
</p>

<p align="center">
  <img src="docs/screenshots/analytics.png" alt="Conduit analytics: MRR, active customers, ARPU, SLA hit rate, churn, dunning conversion, days to activate, dispatch completion, open tickets by priority, MRR trend and ticket volume" width="100%">
</p>

## Why this exists

A small fiber ISP runs on the same handful of questions every day. Who is past due and what happens next? Which customers are down behind that cut, and who is telling them? Which technician is free at two o'clock? How long does an order take to become a working circuit?

The systems that answer those questions are usually rented by the subscriber, closed, and shaped for a carrier a hundred times larger. Conduit is the other option: a business support system small enough to read end to end, written by someone who has run fiber operations and had to answer every one of those questions by hand.

Billing and dunning are not cron jobs here. They are durable workflows with history, so a billing run that stops halfway is visible and resumable, and a retry does not charge twice.

## What it does

| Area | What you get |
|---|---|
| **Accounts** | Residential and business subscribers, contacts, service locations, labels, notes and a full activity history per account. |
| **Catalog** | Products, categories, bundles, discounts and fees, with coverage areas drawn in PostGIS that decide what can be sold where. |
| **Orders and provisioning** | An order starts a provisioning workflow that tracks each stage to activation and reports how many days it took. |
| **Billing** | Daily billing runs by billing day, invoices from active subscriptions, proration for upgrades and downgrades, account credits, and charges through Stripe with idempotency keys. |
| **Dunning** | A failed payment starts a timed escalation: reminder, formal notice, suspension, cancellation. A payment at any point stops it at once. |
| **Tickets** | Queues, priorities and types, with response and resolution clocks watched by an SLA workflow. |
| **Incidents** | One outage ticket with every affected customer's ticket linked beneath it, so a fiber cut is worked once and everyone affected is in one place. |
| **Dispatch** | A board per day and per technician, working-hour schedules with exceptions, and availability checks before a job is assigned. |
| **Customer portal** | Customers sign in to see service status, bills and tickets, pay an invoice through Stripe and open a ticket. |
| **Communications** | Templates with variables for email, a send log, and delivery through Resend. |
| **Integrations** | Signed outbound webhooks with a delivery log and retry, and API key issuing with scopes. |
| **Analytics and reports** | MRR, ARPU, churn, SLA hit rate, dunning conversion, days to activate and dispatch completion, plus reports for monthly P&L, AR aging and dispatch by technician, each with a CSV export. |
| **Administration** | Three staff roles, a knowledge base, organization settings and a searchable audit log. |

## A tour

### One outage, every affected customer

A cut on a feeder is a single incident. The tickets customers opened about it are linked underneath, the SLA clock runs on the incident, and the count of affected customers is always in front of you.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/incident.png" alt="An incident for a fiber cut with SLA response met, resolution due in six hours and nine affected customer tickets linked"></td>
    <td width="50%"><img src="docs/screenshots/tickets.png" alt="The ticket list with priority, status, type, queue and time left on the resolution SLA"></td>
  </tr>
  <tr>
    <td align="center"><sub>An incident with its affected customers</sub></td>
    <td align="center"><sub>The ticket queue with SLA time remaining</sub></td>
  </tr>
</table>

### Put the right technician on the job

The dispatch board shows the day by technician. Each technician has a working schedule with exceptions, and the calendar shows what is already booked before another job is added.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/dispatch.png" alt="The dispatch board: five technicians with their jobs for the day, each marked scheduled, en route or completed"></td>
    <td width="50%"><img src="docs/screenshots/technician-calendar.png" alt="A technician's month calendar with working hours and booked jobs"></td>
  </tr>
  <tr>
    <td align="center"><sub>The dispatch board for a day</sub></td>
    <td align="center"><sub>One technician's calendar</sub></td>
  </tr>
</table>

### Watch the money move

Every billing run, dunning escalation and provisioning job is a workflow you can open. The list shows where each one stands: which notice went out, whether service was suspended, and whether the customer paid.

<p align="center">
  <img src="docs/screenshots/workflows.png" alt="Workflow runs on the dunning tab: each invoice with its status, current stage and resolution" width="100%">
</p>

### Give customers a front door

Customers get their own sign-in, separate from staff, with their balance, service status, bills and tickets.

<p align="center">
  <img src="docs/screenshots/customer-portal.png" alt="The customer portal home: service status, current balance with an unpaid bill, and a button to open a ticket" width="100%">
</p>

<sub>Screenshots show a fictional provider, Granite Valley Fiber, with demo data.</sub>

## How it is built

```mermaid
flowchart LR
    S["Staff console<br/>React 19"] --> A
    C["Customer portal<br/>React 19"] --> A
    A["API<br/>Fastify 5, TypeScript"] --> D[("PostgreSQL 16<br/>PostGIS")]
    A -->|start, signal, query| T["Temporal"]
    T --> W["Workers<br/>Python"]
    W --> D
    W -->|charge| ST["Stripe"]
    ST -->|signed webhooks| H["Webhook listener<br/>own port"]
    H --> D
    H -->|payment signals| T
    A -->|email| R["Resend"]
    A -->|signed events| X["Your systems"]
```

| Part | Where | Notes |
|---|---|---|
| **API** | `api/` | Fastify 5 and TypeScript. JSON schema on input, role guards on every route that changes data, plain SQL through `pg`. |
| **Console and portal** | `web/` | React 19, Vite and TanStack Query. One build serves the staff console and the customer portal. |
| **Workers** | `workers/` | Python on the Temporal SDK: billing cycle, dunning, provisioning, SLA monitor and SLA janitor. |
| **Database** | `db/migrations/` | PostgreSQL 16 with PostGIS. Plain SQL migrations, applied in order. |
| **Inventory** | `inventory/` | A separate stock service with its own database, shown inside the console. |

### Why Temporal

Billing is the part of a BSS that must not be wrong. A billing run here is a workflow: it records the run, finds the accounts due, builds each invoice, charges it, and writes the result. If a worker dies in the middle, the workflow continues from the step it was on. Dunning is one workflow per unpaid invoice that sleeps for days between stages and wakes the moment a payment arrives.

| Workflow | What it does |
|---|---|
| `BillingCycleWorkflow` | Bills one billing-day cohort. One run per date and billing day; each account is charged on its own so one failure does not stop the batch. |
| `DunningWorkflow` | Day 5 reminder, day 15 formal notice, day 30 suspension, day 60 cancellation. A payment signal ends it at any stage. |
| `ProvisioningWorkflow` | Carries an order from created to active and records each stage. |
| `SlaMonitorWorkflow` | Watches a ticket's response and resolution deadlines. |

## What is real and what is not

This is a working system, not a finished product. In plain terms:

**Working and tested.** Accounts, catalog, orders, subscriptions, invoices, proration, Stripe charges and webhooks, dunning, tickets, incidents, dispatch, technician schedules, coverage areas, the customer portal, communications by email, outbound webhooks, analytics, reports, the knowledge base and the audit log. The API suite has more than 300 tests and runs against a real PostgreSQL with PostGIS; the worker suite runs against Temporal's time-skipping server.

**Stubbed, with the integration point marked in the code.**

- Network activation. The provisioning workflow runs end to end, but the call that turns up the circuit on the access platform returns a placeholder (`workers/src/activities/provisioning_activities.py`).
- Sales tax. Every invoice is taxed at zero until a tax provider is wired in (`workers/src/services/tax.py`).
- SMS. Text messages are logged, not sent.
- Paging on an SLA breach. The breach is recorded; no alert leaves the system.
- Import from an existing billing system. The sync workflow exists with a placeholder client.
- Inbound API keys. Keys are issued, hashed and scoped, but no route accepts one yet.

## Quick start

You need Docker, and Node.js 20 or newer for the console.

```bash
git clone https://github.com/CamoRageaholic1/Conduit-OSS-BSS.git
cd Conduit-OSS-BSS
cp .env.example .env
docker compose up -d          # PostgreSQL + PostGIS, Temporal, the API and the workers

curl http://localhost:3000/health

# Create the first staff user
npm ci
DATABASE_URL=postgres://conduit:conduit_dev@localhost:5432/conduit \
  npx tsx api/src/scripts/create-user.ts \
    --email you@example.com --password 'a-long-passphrase' --role admin --name 'You'

# Start the console
npm run dev:web               # http://localhost:5173
```

| Service | Port | What it is |
|---|---|---|
| `api` | 3000 | The Conduit API |
| `db` | 5432 | PostgreSQL with PostGIS |
| `temporal` | 7233 | Temporal |
| `temporal-ui` | 8080 | The Temporal web UI |
| `inventory-api` | 5001 | The inventory service, on loopback |

Inside the container the API also listens on 3001 for Stripe webhooks. Publish that port when you test payments.

The compose stack is for development. Its passwords are fixed and public; do not expose it.

### Run the checks

```bash
npm run typecheck && npm run lint       # every workspace
npm test --workspace=api                # needs DATABASE_URL pointing at a test database
(cd workers && pip install -r requirements.txt -r requirements-dev.txt && pytest)
```

## Repository layout

```
api/                 Fastify API: routes, services, schemas, tests
web/                 React console and customer portal
workers/             Python Temporal workers: workflows, activities, tests
db/migrations/       SQL migrations, applied in order
inventory/           The inventory service
scripts/             Host bootstrap and firewall lockdown
docs/                Design notes, brand and screenshots
.github/workflows/   CI, CodeQL, deploy and dependency updates
```

Design notes worth reading: [the billing cycle workflow](docs/billing-cycle-workflow.md) and [the build plan](docs/build-plan.md).

## Security

A BSS holds every customer's name, address and balance, so the security model is written down in full. [SECURITY.md](SECURITY.md) lists the assets, the trust boundaries, each control with the file it lives in, and what is not covered yet. The short version:

- Every route but sign-in, password reset and the health probes needs a signed token, and a test walks the whole API to prove it.
- Staff and customers are separate identities. A customer token is confined to the portal, and a test calls every staff route with one to prove that too.
- Card numbers never reach Conduit. Stripe holds them; webhooks are signature-checked and idempotent.
- Outbound webhooks are signed so receivers can verify them.
- CI runs the test suites, lint, type checks, image builds and CodeQL on every push.

To report a vulnerability, follow [SECURITY.md](SECURITY.md). Please do not open a public issue.

## License

Proprietary. All rights reserved. See [LICENSE](LICENSE).
