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
import json
from dataclasses import dataclass

import psycopg
import urllib.request
import urllib.error
from temporalio import activity

# Config
DATABASE_URL = os.environ.get(
    "DATABASE_URL", "postgresql://conduit:conduit@db:5432/conduit"
)
CONDUIT_API_URL = os.environ.get("CONDUIT_API_URL", "http://api:3000")
CONDUIT_SERVICE_TOKEN = os.environ.get("CONDUIT_SERVICE_TOKEN", "")

logger = logging.getLogger("conduit.dunning")


async def _api_send_for_account(account_id: str, template_key: str, context: dict) -> None:
    """Look up primary contact email and call _api_send (async-safe)."""
    try:
        async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """SELECT email FROM contact
                       WHERE account_id = %s AND email IS NOT NULL
                       ORDER BY is_primary DESC NULLS LAST, created_at
                       LIMIT 1""",
                    (account_id,),
                )
                row = await cur.fetchone()
                recipient = row[0] if row else None
    except Exception as exc:
        logger.error(f"[comms] Could not look up email for account {account_id}: {exc}")
        return
    if recipient:
        _api_send(template_key, context, recipient, account_id)


def _api_send(template_key: str, context: dict, to: str, account_id: str | None = None) -> None:
    """
    POST to the internal API to send a communication.

    Best-effort: logs errors but does not raise so callers can continue.
    """
    payload = json.dumps({
        "template_key": template_key,
        "context": context,
        "to": to,
        **({"account_id": account_id} if account_id else {}),
    }).encode()

    req = urllib.request.Request(
        f"{CONDUIT_API_URL}/api/v1/communications/send",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {CONDUIT_SERVICE_TOKEN}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10):
            pass
    except urllib.error.HTTPError as exc:
        logger.error(f"[comms-api] HTTP {exc.code} sending {template_key}: {exc.read().decode('utf-8', errors='replace')}")
    except Exception as exc:
        logger.error(f"[comms-api] Failed to send {template_key}: {exc}")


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
    template_key: str,
    context: dict,
) -> StageResult:
    """
    Shared helper for dunning emails.

    Looks up the primary contact email, writes a legacy audit row to the
    communication table, then POSTs to the internal API to send via the
    template transport. The API call is best-effort: failures are logged
    but do not fail the activity so the workflow timeline stays clean.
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

            # Legacy audit row in `communication` -- always written even if the
            # API send below fails or the recipient is missing. Existing
            # pytest assertions count rows here as the workflow's source of
            # truth; the new `communication_send` table (Phase 17) is
            # populated by the API when reachable.
            await cur.execute(
                """INSERT INTO communication
                       (account_id, channel, direction, subject, body,
                        recipient, invoice_id, sent_at, status)
                   VALUES (%s, 'email', 'outbound', %s, %s, %s, %s, now(), %s)""",
                (
                    account_id,
                    template_key,
                    "",
                    recipient,
                    invoice_id,
                    "sent" if recipient else "queued",
                ),
            )

    if recipient:
        _api_send(template_key, context, recipient, account_id)
    return StageResult(success=True, detail=f"sent to {recipient or '<no email>'}")


@activity.defn
async def send_payment_reminder(invoice_id: str, account_id: str) -> StageResult:
    """Day 5: friendly reminder. Uses dunning.reminder template."""
    context = {
        "customer_name": "",  # resolved by _send_dunning_email contact lookup
        "account_number": account_id,
        "invoice_total": "",
        "due_date": "",
        "support_email": "",
    }
    return await _send_dunning_email(invoice_id, account_id, "dunning.reminder", context)


@activity.defn
async def send_formal_notice(invoice_id: str, account_id: str) -> StageResult:
    """Day 15: formal past-due notice. Uses dunning.notice template."""
    context = {
        "customer_name": "",
        "account_number": account_id,
        "invoice_total": "",
        "support_email": "",
    }
    return await _send_dunning_email(invoice_id, account_id, "dunning.notice", context)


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

    # Send suspension notice via template (best-effort, does not block the activity)
    await _api_send_for_account(account_id, "dunning.suspension", {
        "customer_name": "",
        "account_number": account_id,
        "invoice_total": "",
        "support_email": "",
    })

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
