"""
Billing cycle activities — the side-effectful operations that the billing
workflow orchestrates.

Activities in this module:
  - find_billable_accounts: Query accounts due for billing today
  - generate_invoice: Create invoice + line items from active subscriptions
  - charge_invoice: Hit Stripe PaymentIntents API with idempotency key
  - record_payment_result: Write transaction row and update invoice status
  - complete_billing_run: Finalize the billing_run record with stats

Design principles:
  - Each activity is idempotent (safe to retry on failure)
  - All money in integer cents (BIGINT), no floats
  - Stripe charges use idempotency keys derived from invoice ID
  - DB operations use explicit transactions where atomicity matters
"""

import os
import logging
from datetime import date
from dataclasses import dataclass

import httpx
import psycopg
from temporalio import activity

from src.services.tax import TaxInput, calculate_tax

# ── Config ─────────────────────────────────────────
DATABASE_URL = os.environ.get("DATABASE_URL", "postgresql://conduit:conduit@db:5432/conduit")
STRIPE_SECRET_KEY = os.environ.get("STRIPE_SECRET_KEY", "")
STRIPE_API_BASE = "https://api.stripe.com/v1"

logger = logging.getLogger("conduit.billing")


# ── Data classes ───────────────────────────────────

@dataclass
class BillableAccount:
    account_id: str
    account_number: str
    stripe_customer_id: str | None
    billing_day: int


@dataclass
class InvoiceResult:
    invoice_id: str
    invoice_number: str
    account_id: str
    total_cents: int
    line_count: int


@dataclass
class ChargeResult:
    invoice_id: str
    success: bool
    payment_intent_id: str | None = None
    error_message: str | None = None


@dataclass
class BillingRunStats:
    accounts_billed: int = 0
    invoices_created: int = 0
    total_charged_cents: int = 0
    charges_succeeded: int = 0
    charges_failed: int = 0


# ── Activities ─────────────────────────────────────

@activity.defn
async def create_billing_run(billing_day: int, workflow_id: str) -> str:
    """
    Create a billing_run record. Returns the run ID.
    Raises if a run for today + billing_day already exists (idempotency guard).
    """
    today = date.today()

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            # Check for existing non-failed run (unique index enforces this too)
            await cur.execute(
                """SELECT id FROM billing_run
                   WHERE run_date = %s AND billing_day = %s AND status != 'failed'""",
                (today, billing_day),
            )
            existing = await cur.fetchone()
            if existing:
                logger.info(f"Billing run already exists for {today} day={billing_day}: {existing[0]}")
                return str(existing[0])

            await cur.execute(
                """INSERT INTO billing_run (run_date, billing_day, workflow_id, status)
                   VALUES (%s, %s, %s, 'running')
                   RETURNING id""",
                (today, billing_day, workflow_id),
            )
            row = await cur.fetchone()
            await conn.commit()
            if row is None:
                raise RuntimeError("INSERT ... RETURNING id produced no row")
            run_id = str(row[0])
            logger.info(f"Created billing run {run_id} for {today} day={billing_day}")
            return run_id


@activity.defn
async def find_billable_accounts(billing_day: int) -> list[dict]:
    """
    Find all active accounts whose billing_day matches today.
    Returns list of account dicts with stripe_customer_id.
    """
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """SELECT a.id, a.account_number, a.stripe_customer_id, a.billing_day
                   FROM account a
                   WHERE a.status = 'active'
                     AND a.billing_day = %s
                     AND a.stripe_customer_id IS NOT NULL
                   ORDER BY a.account_number""",
                (billing_day,),
            )
            rows = await cur.fetchall()

    accounts = [
        {
            "account_id": str(row[0]),
            "account_number": row[1],
            "stripe_customer_id": row[2],
            "billing_day": row[3],
        }
        for row in rows
    ]

    logger.info(f"Found {len(accounts)} billable accounts for billing_day={billing_day}")
    return accounts


@activity.defn
async def generate_invoice(params: dict) -> dict | None:
    """
    Generate an invoice for a single account.

    Params:
      - account_id: UUID string
      - period_start: ISO date string (YYYY-MM-DD)
      - period_end: ISO date string (YYYY-MM-DD)

    Returns InvoiceResult as dict, or None-equivalent if no active subscriptions.

    Idempotency: checks if an invoice already exists for this account + period.
    """
    account_id = params["account_id"]
    period_start = params["period_start"]
    period_end = params["period_end"]

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            # Idempotency: skip if invoice already exists for this period
            await cur.execute(
                """SELECT id, invoice_number, total_cents FROM invoice
                   WHERE account_id = %s AND period_start = %s AND period_end = %s
                     AND status != 'void'""",
                (account_id, period_start, period_end),
            )
            existing = await cur.fetchone()
            if existing:
                logger.info(f"Invoice already exists for {account_id} period {period_start}-{period_end}")
                return {
                    "invoice_id": str(existing[0]),
                    "invoice_number": existing[1],
                    "account_id": account_id,
                    "total_cents": existing[2],
                    "line_count": 0,  # not re-counted
                    "already_existed": True,
                }

            # Get active subscriptions with product pricing
            await cur.execute(
                """SELECT s.id, s.quantity, s.override_price_cents,
                          p.name, p.price_cents,
                          d.discount_type, d.value as discount_value, d.max_months,
                          s.discount_months_used
                   FROM subscription s
                   JOIN product p ON s.product_id = p.id
                   LEFT JOIN discount d ON s.discount_id = d.id
                   WHERE s.account_id = %s AND s.status = 'active'""",
                (account_id,),
            )
            subs = await cur.fetchall()

            if not subs:
                logger.info(f"No active subscriptions for account {account_id}, skipping")
                return None

            # Generate invoice number: INV-YYYYMM-NNNNNN
            await cur.execute("SELECT nextval('invoice_number_seq')")
            seq_row = await cur.fetchone()
            if seq_row is None:
                raise RuntimeError("nextval returned no row")
            seq_val = seq_row[0]
            today = date.today()
            invoice_number = f"INV-{today.strftime('%Y%m')}-{seq_val:06d}"

            # Calculate line items
            line_items = []
            subtotal_cents = 0

            for sub in subs:
                sub_id, quantity, override_price, product_name, price_cents, \
                    discount_type, discount_value, max_months, months_used = sub

                # Use override price if set, otherwise product price
                unit_price = override_price if override_price is not None else price_cents
                line_total = unit_price * quantity

                # Apply discount if applicable
                discount_amount = 0
                if discount_type and (max_months is None or months_used < max_months):
                    if discount_type == "percentage":
                        discount_amount = int(line_total * float(discount_value) / 100)
                    elif discount_type == "fixed_amount":
                        discount_amount = int(discount_value)
                    line_total -= discount_amount

                    # Increment discount months used
                    await cur.execute(
                        "UPDATE subscription SET discount_months_used = discount_months_used + 1 WHERE id = %s",
                        (str(sub_id),),
                    )

                line_items.append({
                    "subscription_id": str(sub_id),
                    "description": product_name,
                    "quantity": quantity,
                    "unit_price_cents": unit_price,
                    "total_cents": line_total,
                })
                subtotal_cents += line_total

            # Apply pending account credits (downgrade prorations, goodwill, etc).
            # FIFO order, no partial application: a credit either fully fits in the
            # remaining subtotal or stays pending for next month. Keeps the math
            # simple and the customer's credit value intact.
            await cur.execute(
                """SELECT id, amount_cents, description
                     FROM account_credit
                    WHERE account_id = %s AND status = 'pending'
                    ORDER BY created_at""",
                (account_id,),
            )
            pending_credits = await cur.fetchall()

            credits_applied: list[tuple] = []
            remaining = subtotal_cents
            for credit_id, credit_amount, credit_desc in pending_credits:
                if credit_amount > remaining:
                    # Doesn't fit fully -- defer to next month rather than split.
                    continue
                credits_applied.append((credit_id, credit_amount, credit_desc))
                remaining -= credit_amount

            for _credit_id, credit_amount, credit_desc in credits_applied:
                line_items.append({
                    "subscription_id": None,
                    "description": credit_desc or "Account credit",
                    "quantity": 1,
                    "unit_price_cents": -credit_amount,
                    "total_cents": -credit_amount,
                })
                subtotal_cents -= credit_amount

            # Tax calculation via pluggable provider (see services/tax.py).
            # Stub returns $0.00 but the full provider input is built here so
            # the real provider integration is a one-file change.
            await cur.execute(
                """SELECT a.tax_exempt, a.tax_exempt_id,
                          sl.state, sl.city, sl.county, sl.zip
                     FROM account a
                     LEFT JOIN service_location sl ON sl.id = a.service_location_id
                    WHERE a.id = %s""",
                (account_id,),
            )
            tax_ctx = await cur.fetchone()
            tax_input = TaxInput(
                account_id=account_id,
                subtotal_cents=subtotal_cents,
                service_state=tax_ctx[2] if tax_ctx else None,
                service_city=tax_ctx[3] if tax_ctx else None,
                service_county=tax_ctx[4] if tax_ctx else None,
                service_zip=tax_ctx[5] if tax_ctx else None,
                tax_exempt=bool(tax_ctx[0]) if tax_ctx else False,
                tax_exempt_id=tax_ctx[1] if tax_ctx else None,
                line_items=line_items,
            )
            tax_result = await calculate_tax(tax_input)
            tax_cents = tax_result.total_tax_cents
            total_cents = subtotal_cents + tax_cents

            # Append tax breakdown as line items so the invoice shows what
            # was taxed and at what rate. Each TaxLineItem becomes one
            # invoice_line row with subscription_id NULL.
            for tax_line in tax_result.breakdown:
                line_items.append({
                    "subscription_id": None,
                    "description": tax_line.name,
                    "quantity": 1,
                    "unit_price_cents": tax_line.amount_cents,
                    "total_cents": tax_line.amount_cents,
                })

            # Insert invoice
            await cur.execute(
                """INSERT INTO invoice
                     (account_id, invoice_number, status, period_start, period_end,
                      due_date, issued_at, subtotal_cents, tax_cents, total_cents, balance_cents)
                   VALUES (%s, %s, 'issued', %s, %s,
                           %s::date + interval '30 days', NOW(),
                           %s, %s, %s, %s)
                   RETURNING id""",
                (account_id, invoice_number, period_start, period_end,
                 period_end, subtotal_cents, tax_cents, total_cents, total_cents),
            )
            invoice_row = await cur.fetchone()
            if invoice_row is None:
                raise RuntimeError("INSERT invoice ... RETURNING id produced no row")
            invoice_id = str(invoice_row[0])

            # Insert line items
            for idx, item in enumerate(line_items):
                await cur.execute(
                    """INSERT INTO invoice_line
                         (invoice_id, subscription_id, description,
                          quantity, unit_price_cents, total_cents, sort_order)
                       VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                    (invoice_id, item["subscription_id"], item["description"],
                     item["quantity"], item["unit_price_cents"], item["total_cents"], idx),
                )

            # Mark applied credits with this invoice's ID so the audit trail
            # links the consumed credit to the invoice that absorbed it.
            if credits_applied:
                credit_ids = [c[0] for c in credits_applied]
                await cur.execute(
                    """UPDATE account_credit
                          SET status = 'applied',
                              applied_to_invoice_id = %s,
                              applied_at = now(),
                              updated_at = now()
                        WHERE id = ANY(%s)""",
                    (invoice_id, credit_ids),
                )

            await conn.commit()

            logger.info(
                f"Generated invoice {invoice_number} for account {account_id}: "
                f"${total_cents/100:.2f} ({len(line_items)} lines)"
            )

            return {
                "invoice_id": invoice_id,
                "invoice_number": invoice_number,
                "account_id": account_id,
                "total_cents": total_cents,
                "line_count": len(line_items),
                "already_existed": False,
            }


@activity.defn
async def charge_invoice(params: dict) -> dict:
    """
    Charge an invoice via Stripe PaymentIntents API.

    Params:
      - invoice_id: UUID string
      - stripe_customer_id: Stripe customer ID
      - amount_cents: integer amount to charge
      - invoice_number: for description

    Uses idempotency key: conduit-invoice-{invoice_id}
    Returns ChargeResult as dict.
    """
    invoice_id = params["invoice_id"]
    stripe_customer_id = params["stripe_customer_id"]
    amount_cents = params["amount_cents"]
    invoice_number = params.get("invoice_number", invoice_id)

    idempotency_key = f"conduit-invoice-{invoice_id}"

    async with httpx.AsyncClient() as client:
        response = await client.post(
            f"{STRIPE_API_BASE}/payment_intents",
            auth=(STRIPE_SECRET_KEY, ""),
            data={
                "amount": str(amount_cents),
                "currency": "usd",
                "customer": stripe_customer_id,
                "off_session": "true",
                "confirm": "true",
                "description": f"Conduit invoice {invoice_number}",
                "metadata[conduit_invoice_id]": invoice_id,
            },
            headers={"Idempotency-Key": idempotency_key},
            timeout=30.0,
        )

    if response.status_code in (200, 201):
        data = response.json()
        pi_id = data.get("id")
        pi_status = data.get("status")

        if pi_status == "succeeded":
            logger.info(f"Charge succeeded for invoice {invoice_id}: {pi_id}")
            return {
                "invoice_id": invoice_id,
                "success": True,
                "payment_intent_id": pi_id,
                "error_message": None,
            }
        else:
            # Payment requires action or is processing — not immediately succeeded
            logger.warning(f"Charge pending for invoice {invoice_id}: status={pi_status}")
            return {
                "invoice_id": invoice_id,
                "success": False,
                "payment_intent_id": pi_id,
                "error_message": f"Payment status: {pi_status}",
            }
    else:
        error_data = response.json() if response.headers.get("content-type", "").startswith("application/json") else {}
        error_msg = error_data.get("error", {}).get("message", f"HTTP {response.status_code}")
        logger.error(f"Charge failed for invoice {invoice_id}: {error_msg}")
        return {
            "invoice_id": invoice_id,
            "success": False,
            "payment_intent_id": None,
            "error_message": error_msg,
        }


@activity.defn
async def record_payment_result(params: dict) -> None:
    """
    Record payment result in the transaction table and update invoice status.

    Params:
      - invoice_id: UUID
      - account_id: UUID
      - success: bool
      - payment_intent_id: str or None
      - amount_cents: int
      - error_message: str or None
    """
    invoice_id = params["invoice_id"]
    account_id = params["account_id"]
    success = params["success"]
    payment_intent_id = params.get("payment_intent_id")
    amount_cents = params["amount_cents"]
    error_message = params.get("error_message")

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            if success:
                # Mark invoice paid
                await cur.execute(
                    """UPDATE invoice SET status = 'paid', paid_at = NOW(),
                              balance_cents = 0, updated_at = NOW()
                       WHERE id = %s""",
                    (invoice_id,),
                )
                # Record successful transaction
                await cur.execute(
                    """INSERT INTO transaction
                         (account_id, invoice_id, status, amount_cents, currency,
                          processor, processor_txn_id, idempotency_key, txn_type)
                       VALUES (%s, %s, 'completed', %s, 'USD',
                               'stripe', %s, %s, 'payment')
                       ON CONFLICT (idempotency_key) DO NOTHING""",
                    (account_id, invoice_id, amount_cents,
                     payment_intent_id, f"conduit-invoice-{invoice_id}"),
                )
            else:
                # Mark invoice as overdue (payment failed)
                await cur.execute(
                    """UPDATE invoice SET status = 'overdue', updated_at = NOW()
                       WHERE id = %s AND status NOT IN ('paid', 'void')""",
                    (invoice_id,),
                )
                # Record failed transaction
                await cur.execute(
                    """INSERT INTO transaction
                         (account_id, invoice_id, status, amount_cents, currency,
                          processor, processor_txn_id, idempotency_key, txn_type,
                          failure_reason)
                       VALUES (%s, %s, 'failed', %s, 'USD',
                               'stripe', %s, %s, 'payment', %s)
                       ON CONFLICT (idempotency_key) DO NOTHING""",
                    (account_id, invoice_id, amount_cents,
                     payment_intent_id, f"conduit-invoice-{invoice_id}",
                     error_message),
                )

            await conn.commit()

    status_word = "succeeded" if success else "failed"
    logger.info(f"Recorded payment {status_word} for invoice {invoice_id}")


@activity.defn
async def complete_billing_run(params: dict) -> None:
    """
    Finalize the billing_run record with aggregate stats.

    Params:
      - run_id: UUID string
      - stats: dict with accounts_billed, invoices_created, etc.
      - status: 'completed' or 'failed'
      - error_message: optional
    """
    run_id = params["run_id"]
    stats = params.get("stats", {})
    status = params.get("status", "completed")
    error_message = params.get("error_message")

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """UPDATE billing_run
                   SET status = %s,
                       accounts_billed = %s,
                       invoices_created = %s,
                       total_charged_cents = %s,
                       charges_succeeded = %s,
                       charges_failed = %s,
                       error_message = %s,
                       completed_at = NOW()
                   WHERE id = %s""",
                (
                    status,
                    stats.get("accounts_billed", 0),
                    stats.get("invoices_created", 0),
                    stats.get("total_charged_cents", 0),
                    stats.get("charges_succeeded", 0),
                    stats.get("charges_failed", 0),
                    error_message,
                    run_id,
                ),
            )
            await conn.commit()

    logger.info(f"Billing run {run_id} completed: {status}")
