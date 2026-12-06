# Security

Conduit is a business support system for an internet service provider: subscriber accounts, billing, payments, tickets, outages, dispatch and provisioning. It has four surfaces: a staff API (`api/`), a staff web console and a customer portal (`web/`), background workers on Temporal (`workers/`), and a Stripe webhook receiver. This document says what is protected, where the trust boundaries are, which controls exist and where they live in the code, and what is not covered.

Security contact: CamoZeroDay, the maintainer.

## Reporting a vulnerability

Report security problems privately. Do not open a public issue, pull request or discussion for one, because a public report can expose people before a fix exists.

- Email **security@osisekfamily.com** with the details.
- If this repository's Security tab shows "Report a vulnerability", you can use that instead.

Include:

- the commit you used (`git rev-parse HEAD`);
- steps to reproduce, with a minimal request if you can make one;
- the impact as you understand it: what an attacker could read, change or do.

Use test data in your report. Never include real passwords, keys, tokens or subscriber data.

Please give the project time to fix the issue before you publish it. Only the latest commit on the default branch is supported.

## Assets

| Asset | Where it lives | Why it matters |
|---|---|---|
| Subscriber accounts, contacts and service addresses | PostgreSQL (`account`, `contact`, `service_location`) | Personal data of every customer |
| Invoices, payments and balances | PostgreSQL (`invoice`, `invoice_line`, `transaction`) | Money owed and money received |
| Payment methods | Stripe. PostgreSQL holds the processor's token, last four and expiry only | Card data never reaches Conduit |
| Tickets, incidents and dispatch | PostgreSQL | Customer conversations and where a technician will be |
| Staff and customer sign-ins | PostgreSQL (`app_user`, `customer_user`), bcrypt hashes | Access to everything above |
| The activity log | PostgreSQL (`activity`) | The record of who changed what |
| Signing and processor secrets | `JWT_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `CONDUIT_SERVICE_TOKEN` in the environment | Forging sessions, moving money, sending mail as the provider |

## Trust boundaries

```
 staff browser ────┐
 customer browser ─┼─TLS─> reverse proxy ──> Fastify API (:3000) ──> PostgreSQL + PostGIS
                   │                              │
 Stripe ──signed webhook──> webhook listener (:3001)
                                                  │
                             Temporal <── Python workers ──> Stripe, mail, provisioning
```

- **Browser to API.** Nothing from the browser is trusted. Every route except the two health probes, staff sign-in and the customer sign-in and password-reset routes requires a signed token, checked server-side. A test walks every registered route without a token and fails if one outside that list answers anything but 401 (`api/src/routes/customer-token-scope.test.ts`).
- **Staff and customers.** Staff and customers are separate tables, separate sign-in routes and separate token roles. A customer token is confined to the portal routes in the one hook that every protected route runs (`api/src/app.ts`), so a staff route cannot be reached with one whether or not it also names a role.
- **Stripe to Conduit.** The webhook listener is a separate server on its own port with the raw body, so it shares no parser and no route with the staff API. An event is accepted only when its signature verifies (`api/src/routes/webhooks.ts`).
- **Workers to API.** Workers call the API with a service token from the environment. It is an admin credential and is handled as one.

## Threats and controls

### Sign-in and sessions

- Passwords are hashed with bcrypt at cost 12 (`api/src/services/auth.ts`, `api/src/services/customer-auth.ts`).
- Sessions are JWTs signed with `JWT_SECRET`: 12 hours for staff, 24 hours for customers. The API refuses to start unless the secret is at least 32 characters (`api/src/index.ts`).
- A wrong password and an unknown address get the same answer.
- Staff accounts are created by an admin, never by self-registration. New staff passwords need 12 or more characters.
- Customer password reset uses a 32-byte random token that expires after one hour and is cleared on use. The request route always answers the same way, so it does not reveal whether an address has an account (`api/src/routes/customer-auth.ts`).

### Authorization

- Three staff roles in a strict order: admin, operator, read_only. Every route that changes data names the level it needs (`api/src/auth-guards.ts`): 84 routes need operator, 16 need admin.
- The customer portal reads the account id from the verified token, never from the request, and answers another account's invoice or ticket with 404.
- The same test file signs a customer token and calls every route in the API. All staff routes must answer 403 and the portal routes 200. It also checks that a read-only staff token still reads and is refused on the portal.

### Payments

- Card numbers never touch Conduit. The browser sends them to Stripe, and Conduit stores the token Stripe returns, with the last four and expiry for display.
- Webhook events are verified with Stripe's signature check before anything is read from them.
- Each payment row carries an idempotency key with a unique constraint, so a replayed or duplicated event records nothing twice.
- Charging, refunding and adding a payment method need operator or higher.

### Injection and input

- Request bodies and queries are checked against JSON schemas (`api/src/schemas.ts`). Body schemas reject unknown properties, so a client cannot write a column the route did not intend. A few older routes check their input in the handler instead.
- SQL values are bound parameters. Filters are built from a fixed set of column names with numbered placeholders; no request text is placed in a statement.
- The web console renders text as text. The one exception is knowledge base articles, which are Markdown: the renderer escapes HTML before it does anything else and keeps a link only when it is http, https, mailto, tel or a path on the same site (`web/src/routes/kb/markdown.ts`).
- Communication templates are filled on the server by plain variable substitution.

### Integrations

- API keys are generated from 22 random bytes. Only the SHA-256 hash and a short prefix are stored, and the full key is shown once (`api/src/services/api-key-auth.ts`).
- Outbound webhooks are signed: `X-Conduit-Signature: sha256=<hmac>` over the body with the endpoint's own secret, so a receiver can verify the sender (`api/src/services/events.ts`).
- Creating and revoking keys, and adding, changing or removing webhook endpoints, is admin only.

### Workflows

- Billing runs, dunning, provisioning and SLA monitoring run as Temporal workflows. A step that fails is retried by the engine and its history is kept, so a half-finished billing run is visible and resumable, not silent.
- Workflow ids come from the business key: the run date and billing day, the order's account, the ticket. A second request for a billing run that is already going joins it instead of starting another, and `billing_run` allows one run that did not fail per date and billing day.

### Inventory module

`inventory/backend` is a separate service with its own database. It binds to loopback, sets security headers with helmet, rate limits its API, and allows only the origins listed in `ALLOWED_ORIGINS`.

## Activity log

Changes to accounts, the catalog, orders, invoices, tickets, incidents, dispatch, dunning, staff users and settings write a row to `activity` with the actor, the action, the record and the time. Staff can search it in the console under System, and through `GET /api/v1/audit`. Rows are written once: no route or worker updates or deletes one.

## Data retention

- Business records are kept until someone removes them. There is no automatic expiry.
- Cancelled accounts keep their invoices and payments, because billing history has to outlive the subscription.
- Temporal keeps workflow history for its configured retention period.
- Backups are the deployment's job. Nothing in this repository takes one.

## Deployment hardening

- `scripts/firewall-lockdown.sh` rebuilds the host firewall to a minimal list: web ports open to Cloudflare's published ranges only, SSH to named addresses only, everything else dropped. It aborts instead of leaving SSH open or locked out.
- Deploys run on a self-hosted runner on the host itself, after CI passes on the default branch. No inbound SSH and no long-lived deploy key are involved (`.github/workflows/deploy.yml`).
- CI runs the API suite against PostgreSQL with PostGIS, the worker suite against Temporal's time-skipping server, lint and type checks for every package, image builds and CodeQL for TypeScript, Python and the workflows themselves.
- Dependabot keeps npm, pip, base images and workflow actions current.
- Secrets come from the environment. `.env.example` holds placeholders and development defaults only.

## Known limits

- **The API does not rate limit sign-in or lock accounts.** Put it behind a proxy that does. A rate limiting rule on `/api/v1/auth/login` and `/api/v1/customer/login` at the edge is the expected control.
- **CORS reflects the request origin.** Sessions are bearer tokens, not cookies, so another site cannot ride a signed-in browser, but the API should be pinned to the console's origin before it is exposed more widely.
- **No security headers from the API itself.** The reverse proxy in front of the console is expected to set the Content Security Policy and frame rules.
- **Session tokens are in browser storage and cannot be revoked one at a time.** A token ends when it expires. Disabling a staff account stops new sign-ins, not a token already issued.
- **A disabled staff account gets a different sign-in message** than an unknown one.
- **No second factor.** Staff sign-in is a password.
- **The customer password-reset token is stored as issued,** not hashed, for its one-hour life.
- **Inbound API keys are issued and stored but not yet accepted by any route.** The verifier exists and is tested; no endpoint uses it yet. Integrations authenticate as a staff user today.
- **The worker service token is a long-lived admin token.** Rotate it by rotating the worker user's sign-in, and keep it out of logs.
- **The docker-compose stack is for development.** Its database passwords are fixed and public. Do not expose it.
- **The activity log is ordinary rows.** Someone with direct database access can change it. It is not signed or shipped off the host.
