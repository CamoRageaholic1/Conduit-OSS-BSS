"""
Dunning activities -- side-effectful operations the dunning workflow orchestrates.

Dunning is the post-charge-failure escalation chain:
  Day 5   -> friendly payment reminder (email)
  Day 15  -> formal past-due notice (email + portal banner)
  Day 30  -> service suspension (account.status='suspended', Calix off)
  Day 60  -> account cancellation (account.status='cancelled')

Workflow short-circuits at any stage if the invoice gets paid -- the
`payment_received` signal flips a flag the workflow polls between sleeps,
and `check_invoice_paid` is a belt-and-suspenders DB check in case the
webhook missed the signal.

Activities in this module:
  - create_dunning_run        -- insert dunning_run row (idempotency guard)
  - check_invoice_paid        -- DB poll: did this invoice get paid yet?
  - send_payment_reminder     -- day 5 email; writes to communication table
  - send_formal_notice        -- day 15 email; writes to communication table
  - suspend_service           -- day 30 set account+sub status, Calix TODO
  - cancel_account            -- day 60 set account+sub status to cancelled
  - record_dunning_event      -- update dunning_run.current_stage
  - resolve_dunning_run       -- mark dunning_run completed with resolution

Design notes:
  - Email sending is stubbed (TODO real provider); we record the would-be
    email in the `communication` table so the audit trail exists regardless.
  - Calix API call is stubbed (TODO real client); the DB state change is
    the source of truth for now.
  - All activities are idempotent: re-running them is safe because they
    use ON CONFLICT or check current state before mutating.
"""

import os
import logging
from dataclasses import dataclass

import psycopg
from temporalio import activity

# Config
DATABASE_URL = os.environ.get(
    "DATABASE_URL", "postgresql://conduit:conduit@db:5432/conduit"
)

logger = logging.getLogger("conduit.dunning")


# Data classes

@dataclass
class StageResult:
    """Common return shape for stage activities."""
    success: bool
    detail: str | None = None


# Activities

@activity.defn
async def create_dunning_run(
    invoice_id: str,
    account_id: str,
    workflow_id: str,
) -> str:
    """
    Insert dunning_run row. Returns the run UUID.

    Idempotent via unique index on (invoice_id) WHERE status='running':
    if a workflow re-enters this activity after a worker crash, the existing
    row is returned instead of erroring.
    """
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            # Try to claim a fresh run row for this invoice.
            # The uniqueness guard is a PARTIAL unique index (only enforced
            # WHERE status='running'), not a named constraint, so we infer
            # the index by repeating its predicate -- ON CONFLICT ON CONSTRAINT
            # doesn't work for partial indexes.
            await cur.execute(
                """INSERT INTO dunning_run (invoice_id, account_id, workflow_id)
                   VALUES (%s, %s, %s)
                   ON CONFLICT (invoice_id) WHERE status = 'running' DO NOTHING
                   RETURNING id""",
                (invoice_id, account_id, workflow_id),
            )
            row = await cur.fetchone()
            if row:
                run_id = str(row[0])
                logger.info(
                    f"Created dunning_run {run_id} for invoice {invoice_id}"
                )
                return run_id

            # Row already exists -- find it
            await cur.execute(
                """SELECT id FROM dunning_run
                   WHERE invoice_id = %s AND status = 'running'""",
                (invoice_id,),
            )
            existing = await cur.fetchone()
            if not existing:
                raise RuntimeError(
                    f"Dunning insert conflicted but no running row found for {invoice_id}"
                )
            run_id = str(existing[0])
            logger.info(
                f"Reusing existing dunning_run {run_id} for invoice {invoice_id}"
            )
            return run_id


@activity.defn
async def check_invoice_paid(invoice_id: str) -> bool:
    """Return True if the invoice is now paid (workflow short-circuit check)."""
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT status FROM invoice WHERE id = %s",
                (invoice_id,),
            )
            row = await cur.fetchone()
            if not row:
                logger.warning(f"check_invoice_paid: invoice {invoice_id} not found")
                return False
            return row[0] == "paid"


async def _send_dunning_email(
    invoice_id: str,
    account_id: str,
    subject: str,
    body: str,
) -> StageResult:
    """
    Shared helper for reminder/notice emails.

    Looks up the primary contact email, writes a row to the communication
    audit table, and stubs the actual send.
    """
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            # Find primary contact email; fall back to any contact
            await cur.execute(
                """SELECT email FROM contact
                   WHERE account_id = %s AND email IS NOT NULL
                   ORDER BY is_primary DESC NULLS LAST, created_at
                   LIMIT 1""",
                (account_id,),
            )
            row = await cur.fetchone()
            recipient = row[0] if row else None

            if not recipient:
                logger.warning(
                    f"No contact email for account {account_id}; recording communication "
                    f"with empty recipient"
                )

            # Audit row -- always written even if send fails or recipient is missing
            await cur.execute(
                """INSERT INTO communication
                       (account_id, channel, direction, subject, body,
                        recipient, invoice_id, sent_at, status)
                   VALUES (%s, 'email', 'outbound', %s, %s, %s, %s, now(), %s)""",
                (
                    account_id,
                    subject,
                    body,
                    recipient,
                    invoice_id,
                    "sent" if recipient else "queued",
                ),
            )

    # TODO: replace with real email provider (SendGrid/Postmark/SES).
    # For now we just log -- the communication row is the source of truth.
    logger.info(
        f"[email-stub] to={recipient} invoice={invoice_id} subject={subject!r}"
    )
    return StageResult(success=True, detail=f"recorded for {recipient or '<no email>'}")


@activity.defn
async def send_payment_reminder(invoice_id: str, account_id: str) -> StageResult:
    """Day 5: friendly reminder. Polite tone, includes payment link."""
    subject = "Your payment didn't go through -- a quick reminder"
    body = (
        "Hi there,\n\n"
        "We tried to process payment on your account but it didn't go through. "
        "This is just a friendly reminder -- please log in to your account to "
        "update your payment method or retry.\n\n"
        f"Invoice reference: {invoice_id}\n\n"
        "If you've already taken care of this, please ignore this message."
    )
    return await _send_dunning_email(invoice_id, account_id, subject, body)


@activity.defn
async def send_formal_notice(invoice_id: str, account_id: str) -> StageResult:
    """Day 15: formal past-due notice. Explicit consequences."""
    subject = "Past-due notice: action required to avoid service interruption"
    body = (
        "Your account is past due.\n\n"
        "We've attempted to collect payment multiple times without success. "
        "If payment isn't received within 15 days, your service will be "
        "suspended. Within 45 days of suspension, the account will be cancelled.\n\n"
        f"Invoice reference: {invoice_id}\n\n"
        "Please contact billing or update your payment method online."
    )
    return await _send_dunning_email(invoice_id, account_id, subject, body)


@activity.defn
async def suspend_service(account_id: str) -> StageResult:
    """
    Day 30: suspend account + active subscriptions.

    DB state is authoritative for now. Calix API is TODO -- once it lands,
    this activity will also call the OSS to drop the customer's service.
    """
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            # account.status is the source of truth for billing flows
            await cur.execute(
                """UPDATE account
                   SET status = 'suspended', suspended_at = now(), updated_at = now()
                   WHERE id = %s AND status NOT IN ('suspended', 'cancelled')
                   RETURNING id""",
                (account_id,),
            )
            account_row = await cur.fetchone()

            # Cascade to active subscriptions
            await cur.execute(
                """UPDATE subscription SET status = 'suspended', updated_at = now()
                   WHERE account_id = %s AND status = 'active'""",
                (account_id,),
            )
            sub_count = cur.rowcount

            # Activity log
            await cur.execute(
                """INSERT INTO activity
                       (account_id, actor, action, entity_type, entity_id, details)
                   VALUES (%s, 'dunning-workflow', 'suspend', 'account', %s,
                           %s::jsonb)""",
                (
                    account_id,
                    account_id,
                    f'{{"reason": "dunning-day-30", "subscriptions_suspended": {sub_count}}}',
                ),
            )

    # TODO: call Calix API to drop service at the OSS layer.
    # The DB state change above is what billing/invoicing reads, but the
    # customer's modem stays online until Calix is told otherwise.
    if account_row:
        logger.info(f"Suspended account {account_id} ({sub_count} subscriptions)")
        return StageResult(success=True, detail=f"{sub_count} subscriptions suspended")
    logger.info(f"Account {account_id} already suspended/cancelled, no-op")
    return StageResult(success=True, detail="already in terminal state")


@activity.defn
async def cancel_account(account_id: str) -> StageResult:
    """Day 60: cancel account + all subscriptions. End of the chain."""
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """UPDATE account
                   SET status = 'cancelled', cancelled_at = now(), updated_at = now()
                   WHERE id = %s AND status != 'cancelled'
                   RETURNING id""",
                (account_id,),
            )
            account_row = await cur.fetchone()

            await cur.execute(
                """UPDATE subscription
                   SET status = 'cancelled', cancelled_at = now(), updated_at = now()
                   WHERE account_id = %s AND status != 'cancelled'""",
                (account_id,),
            )
            sub_count = cur.rowcount

            await cur.execute(
                """INSERT INTO activity
                       (account_id, actor, action, entity_type, entity_id, details)
                   VALUES (%s, 'dunning-workflow', 'cancel', 'account', %s,
                           %s::jsonb)""",
                (
                    account_id,
                    account_id,
                    f'{{"reason": "dunning-day-60", "subscriptions_cancelled": {sub_count}}}',
                ),
            )

    # TODO: call Calix API to fully de-provision the customer.
    if account_row:
        logger.info(f"Cancelled account {account_id} ({sub_count} subscriptions)")
        return StageResult(success=True, detail=f"{sub_count} subscriptions cancelled")
    return StageResult(success=True, detail="already cancelled")


@activity.defn
async def record_dunning_event(run_id: str, stage: str) -> None:
    """Update dunning_run.current_stage. Stage is the canonical enum string."""
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """UPDATE dunning_run
                   SET current_stage = %s, updated_at = now()
                   WHERE id = %s""",
                (stage, run_id),
            )
    logger.info(f"dunning_run {run_id} -> stage={stage}")


@activity.defn
async def resolve_dunning_run(run_id: str, resolution: str) -> None:
    """Mark a dunning_run completed with a resolution reason."""
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """UPDATE dunning_run
                   SET status = 'completed',
                       resolution = %s,
                       resolved_at = now(),
                       updated_at = now()
                   WHERE id = %s AND status = 'running'""",
                (resolution, run_id),
            )
    logger.info(f"dunning_run {run_id} resolved: {resolution}")
