# Stripe end-to-end test (payment failure → dunning workflow)

This walks the **full** real-Stripe loop on the dev VM:

1. Create a Stripe **test mode** customer with a card that declines
2. Wire that customer to a Conduit account
3. Trigger a billing run that generates an invoice and tries to charge it
4. Watch the charge fail, Stripe's webhook fire, and the **DunningWorkflow**
   start automatically
5. Use compressed day-offsets so the workflow walks the whole 60-day
   chain in seconds and we can verify all four stages execute

Everything is in **test mode** — no real money moves. The Stripe CLI's
`listen` forwards real events from your test-mode Stripe account back to
your local API.

Run all of this on the dev VM (`ssh root@172.236.110.47`).

---

## Prerequisites

1. **Stripe account in test mode.** Sign in at https://dashboard.stripe.com,
   make sure the **TEST DATA** toggle is on (top left).
2. **Test API keys.** From the dashboard:
   - Get your **secret key** at `https://dashboard.stripe.com/test/apikeys`
     (starts with `sk_test_...`).
3. **Stripe CLI authenticated.** Already installed by the bootstrap script.

```bash
# On the VM:
stripe login
# It prints a URL; open it in your browser, click "Allow access".
```

---

## Setup: four terminals

```bash
# Tab 1 — Temporal dev server
temporal server start-dev --db-filename ~/temporal.db

# Tab 2 — API + webhook server
cd ~/Conduit-OSS-BSS
export STRIPE_SECRET_KEY="sk_test_..."           # your test secret key
export STRIPE_WEBHOOK_SECRET=""                  # filled in below

# Start the Stripe CLI listener first so you can grab the webhook secret:
# (In a tmp tab) stripe listen --forward-to localhost:3001/webhooks/stripe
# It prints something like:
#   Ready! Your webhook signing secret is whsec_abcdef123... (^C to quit)
# Copy whsec_... into STRIPE_WEBHOOK_SECRET, then run the API:

DATABASE_URL=postgresql://conduit:conduit@localhost:5432/conduit \
    TEMPORAL_ADDRESS=localhost:7233 \
    STRIPE_SECRET_KEY="$STRIPE_SECRET_KEY" \
    STRIPE_WEBHOOK_SECRET="$STRIPE_WEBHOOK_SECRET" \
    npm run dev --workspace=api

# Tab 3 — Worker
cd ~/Conduit-OSS-BSS/workers
DATABASE_URL=postgresql://conduit:conduit@localhost:5432/conduit \
    TEMPORAL_ADDRESS=localhost:7233 \
    STRIPE_SECRET_KEY="$STRIPE_SECRET_KEY" \
    .venv/bin/python -m src.worker

# Tab 4 — Stripe CLI webhook forwarder
# This must be running for the API to receive Stripe events.
stripe listen --forward-to localhost:3001/webhooks/stripe
```

You should now have: Temporal on :7233 + UI :8080, API on :3000, webhook
endpoint on :3001, worker connected to Temporal, Stripe CLI forwarding
test-mode events.

---

## Step 1: Create a Stripe customer with a declining card

```bash
# In a fifth shell, source the secret key:
export STRIPE_SECRET_KEY="sk_test_..."

# Create the customer:
CUSTOMER_ID=$(stripe customers create \
    --email "decline-test@conduit.dev" \
    --name "Decline Test Customer" \
    | jq -r '.id')
echo "Customer: $CUSTOMER_ID"

# Attach a card that succeeds attachment but FAILS on charge. Stripe's
# canonical "card_declined / generic_decline" tokens:
#   tok_chargeDeclined       -- always declines
#   pm_card_chargeDeclined   -- PaymentMethod version
# Using the PaymentMethod token directly:
PM_ID=$(stripe payment_methods attach pm_card_chargeDeclined \
    --customer "$CUSTOMER_ID" \
    | jq -r '.id')

# Set it as the customer's default:
stripe customers update "$CUSTOMER_ID" \
    --invoice-settings.default-payment-method "$PM_ID"

echo "Card attached: $PM_ID"
```

## Step 2: Wire the Stripe customer to a Conduit account

The fast path is to insert directly via psql since the order-intake
endpoint doesn't currently take a `stripe_customer_id` (it creates one
from scratch). For a real ops flow we'd build that endpoint; for E2E
testing we cheat with SQL:

```bash
psql -U conduit -d conduit <<SQL
INSERT INTO service_location (address_line1, city, state, zip)
VALUES ('1 Test Way', 'Limerick', 'ME', '04048')
RETURNING id;
SQL
# Note the returned UUID -- call it $LOC_ID below.

LOC_ID="paste-uuid-here"

psql -U conduit -d conduit <<SQL
INSERT INTO account
    (account_number, status, account_type, billing_day,
     stripe_customer_id, service_location_id)
VALUES
    ('E2E-001', 'active', 'residential', 15,
     '$CUSTOMER_ID', '$LOC_ID')
RETURNING id;
SQL
# Note this UUID -- $ACCOUNT_ID below.

ACCOUNT_ID="paste-uuid-here"

# Add a contact (for dunning emails):
psql -U conduit -d conduit -c \
    "INSERT INTO contact (account_id, first_name, last_name, email, is_primary)
     VALUES ('$ACCOUNT_ID', 'Decline', 'Tester', 'decline-test@conduit.dev', true);"

# Create a product if there isn't one:
PRODUCT_ID=$(psql -U conduit -d conduit -tAc \
    "INSERT INTO product (name, price_cents, billing_period, is_active)
     VALUES ('E2E Internet 1G', 9900, 'monthly', true)
     RETURNING id;")

# Subscribe the account:
psql -U conduit -d conduit -c \
    "INSERT INTO subscription
        (account_id, product_id, quantity, status, started_at)
     VALUES ('$ACCOUNT_ID', '$PRODUCT_ID', 1, 'active', now());"
```

## Step 3: Trigger a billing run

```bash
curl -X POST http://localhost:3000/api/v1/billing/run \
    -H 'content-type: application/json' \
    -d '{"billing_day": 15}'
```

Watch:
- **Tab 1 (Temporal)**: the BillingCycleWorkflow starts.
- **Tab 2 (API)**: log line for `Started billing cycle workflow...`.
- **Tab 3 (Worker)**: activity logs — `find_billable_accounts`, `generate_invoice`,
  `charge_invoice`. The charge will fail.
- **Tab 4 (Stripe CLI)**: events stream in:
    - `invoice.created`
    - `payment_intent.created`
    - `payment_intent.payment_failed` ← this is the trigger
- **Tab 2 again**: webhook handler logs the failure and starts the
  DunningWorkflow.

## Step 4: Verify dunning started

```bash
# The webhook should have created a dunning_run row:
psql -U conduit -d conduit -c \
    "SELECT id, current_stage, status, started_at
     FROM dunning_run WHERE account_id = '$ACCOUNT_ID';"
# -> one row, current_stage='started', status='running'

# In the Temporal UI (http://localhost:8080), you can find the workflow
# by ID: dunning-{invoice_id}.
```

The workflow is now waiting up to 5 days for `payment_received`. In real
operation it would walk through reminder → notice → suspend → cancel
over 60 days. For E2E testing, we don't want to wait — let's compress it.

## Step 5: Compress and run the full chain

There's no operator API to retroactively shorten an in-flight workflow's
day offsets — the timer arguments are baked in at workflow start. So
instead, **cancel** this dunning_run and start a fresh one with
compressed offsets via the test-only path:

```bash
# Cancel via Temporal CLI (workflow_id format: dunning-{invoice_id})
psql -U conduit -d conduit -c \
    "SELECT 'dunning-' || invoice_id::text AS workflow_id
     FROM dunning_run WHERE account_id = '$ACCOUNT_ID'
       AND status = 'running';"
# Use that workflow ID:
temporal workflow terminate --workflow-id "dunning-..." \
    --reason "E2E compression test"

# Mark the invoice paid so a fresh run doesn't fight with the same key:
INVOICE_ID=$(psql -U conduit -d conduit -tAc \
    "SELECT id FROM invoice WHERE account_id = '$ACCOUNT_ID'
       ORDER BY created_at DESC LIMIT 1;")

# Start a new dunning manually with compressed offsets. Using the
# Temporal CLI:
temporal workflow start \
    --task-queue conduit-main \
    --type DunningWorkflow \
    --workflow-id "dunning-compressed-$(date +%s)" \
    --input '{
      "invoice_id": "'"$INVOICE_ID"'",
      "account_id": "'"$ACCOUNT_ID"'",
      "reminder_days": 0.0001,
      "notice_days": 0.0002,
      "suspend_days": 0.0003,
      "cancel_days": 0.0004
    }'
```

In ~30 seconds you should see:
- `communication` table gets two new rows (reminder + notice emails)
- `account.status` flips to `suspended` then `cancelled`
- `dunning_run.current_stage` advances through all five values
- `dunning_run.resolution` = `'abandoned'`

```bash
psql -U conduit -d conduit -c "
    SELECT status FROM account WHERE id = '$ACCOUNT_ID';
    SELECT subject, sent_at FROM communication
        WHERE account_id = '$ACCOUNT_ID' ORDER BY sent_at;
    SELECT current_stage, status, resolution, started_at, resolved_at
        FROM dunning_run WHERE account_id = '$ACCOUNT_ID';"
```

## Cleanup

```bash
psql -U conduit -d conduit <<SQL
DELETE FROM communication WHERE account_id = '$ACCOUNT_ID';
DELETE FROM transaction WHERE account_id = '$ACCOUNT_ID';
DELETE FROM invoice_line WHERE invoice_id IN
    (SELECT id FROM invoice WHERE account_id = '$ACCOUNT_ID');
DELETE FROM dunning_run WHERE account_id = '$ACCOUNT_ID';
DELETE FROM invoice WHERE account_id = '$ACCOUNT_ID';
DELETE FROM subscription WHERE account_id = '$ACCOUNT_ID';
DELETE FROM contact WHERE account_id = '$ACCOUNT_ID';
DELETE FROM account WHERE id = '$ACCOUNT_ID';
DELETE FROM service_location WHERE id = '$LOC_ID';
SQL

# Stripe side:
stripe customers delete "$CUSTOMER_ID"
```

---

## What this proves end-to-end

  - Real Stripe **PaymentIntent** lifecycle (create → confirm → declined)
  - Stripe **webhook signature verification** (the `STRIPE_WEBHOOK_SECRET`
    you set actually validates against `Stripe-Signature` headers)
  - Webhook handler **correctly extracts** `conduit_invoice_id` from
    `payment_intent.metadata` and **starts the Temporal workflow**
  - **DunningWorkflow** runs against real Postgres state and real
    Stripe-failed invoice rows
  - All four stage transitions execute, account ends up `cancelled`,
    audit trail is complete

The compression step (Step 5) is the only artificial part — production
will use the real 5/15/30/60-day timers. Everything else is the actual
production code path.
