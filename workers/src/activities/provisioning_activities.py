"""
Account provisioning activities -- side-effectful steps of new-customer onboarding.

Flow the activities support (the workflow ties them together):
  POST /accounts/order
    -> create_account_from_order  -- new account in 'lead' status, contact + service_location
    -> create_provisioning_run    -- audit/idempotency row
    -> activate_via_calix         -- STUB: calls Calix OSS to provision service
    -> [wait for calix_activated signal from webhook]
    -> send_welcome_email         -- queues welcome message
    -> mark_account_active        -- account.status='active', done
    -> resolve_provisioning_run

Calix is the OSS layer that actually turns up the customer's circuit.
For now activate_via_calix returns a synthetic job_id; when the real
client lands, the function signature and return shape stay the same.

Same idempotency pattern as dunning_activities: every activity is safe
to retry, schema-level constraints catch dup inserts, status checks
gate state changes.
"""

from __future__ import annotations

import json
import logging
import os
import urllib.request
import urllib.error
import uuid
from dataclasses import dataclass

import psycopg
from temporalio import activity

DATABASE_URL = os.environ.get(
    "DATABASE_URL", "postgresql://conduit:conduit@localhost:5432/conduit"
)
CONDUIT_API_URL = os.environ.get("CONDUIT_API_URL", "http://api:3000")
CONDUIT_SERVICE_TOKEN = os.environ.get("CONDUIT_SERVICE_TOKEN", "")

logger = logging.getLogger("conduit.provisioning")


@dataclass
class StageResult:
    success: bool
    detail: str | None = None


@activity.defn
async def create_account_from_order(order: dict) -> str:
    """
    Create a new account in 'lead' status from order intake data.

    Expected order keys:
      - account_number:   str (caller-supplied or generated upstream)
      - first_name, last_name, email, phone (contact)
      - address_line1, city, state, zip (service_location)
      - billing_day:      int (1-28), defaults to 15 if missing
      - account_type:     'residential' | 'small_business' | 'enterprise'

    Returns the new account UUID. Idempotent via the unique account_number
    constraint -- a re-run with the same number returns the existing id.
    """
    account_number = order["account_number"]
    billing_day = order.get("billing_day", 15)
    account_type = order.get("account_type", "residential")
    stripe_customer_id = order.get("stripe_customer_id")

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            # Service location first (account FKs to it).
            await cur.execute(
                """INSERT INTO service_location
                       (address_line1, city, state, zip, country)
                   VALUES (%s, %s, %s, %s, %s)
                   RETURNING id""",
                (
                    order["address_line1"],
                    order["city"],
                    order["state"],
                    order["zip"],
                    order.get("country", "US"),
                ),
            )
            loc_row = await cur.fetchone()
            if loc_row is None:
                raise RuntimeError("service_location insert returned no row")
            service_location_id = loc_row[0]

            # Account. Idempotent on account_number. stripe_customer_id is
            # optional -- when provided here it skips the separate
            # POST /accounts/:id/stripe-customer step.
            await cur.execute(
                """INSERT INTO account
                       (account_number, status, account_type, billing_day,
                        service_location_id, stripe_customer_id)
                   VALUES (%s, 'lead', %s, %s, %s, %s)
                   ON CONFLICT (account_number) DO UPDATE
                       SET stripe_customer_id = COALESCE(
                               account.stripe_customer_id,
                               EXCLUDED.stripe_customer_id),
                           updated_at = now()
                   RETURNING id""",
                (account_number, account_type, billing_day, service_location_id,
                 stripe_customer_id),
            )
            acct_row = await cur.fetchone()
            if acct_row is None:
                raise RuntimeError("account insert/update returned no row")
            account_id = str(acct_row[0])

            # Primary contact.
            await cur.execute(
                """INSERT INTO contact
                       (account_id, first_name, last_name, email, phone, is_primary)
                   VALUES (%s, %s, %s, %s, %s, true)
                   ON CONFLICT DO NOTHING""",
                (
                    account_id,
                    order["first_name"],
                    order["last_name"],
                    order.get("email"),
                    order.get("phone"),
                ),
            )

            await conn.commit()
            logger.info(
                f"Created account {account_id} ({account_number}) from order intake"
            )
            return account_id


@activity.defn
async def create_provisioning_run(account_id: str, workflow_id: str) -> str:
    """Insert provisioning_run row. Idempotent via partial unique index."""
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """INSERT INTO provisioning_run (account_id, workflow_id)
                   VALUES (%s, %s)
                   ON CONFLICT (account_id) WHERE status = 'running' DO NOTHING
                   RETURNING id""",
                (account_id, workflow_id),
            )
            row = await cur.fetchone()
            if row:
                run_id = str(row[0])
                logger.info(f"Created provisioning_run {run_id} for account {account_id}")
                return run_id

            await cur.execute(
                """SELECT id FROM provisioning_run
                   WHERE account_id = %s AND status = 'running'""",
                (account_id,),
            )
            existing = await cur.fetchone()
            if existing is None:
                raise RuntimeError(
                    f"Provisioning insert conflicted but no running row found for {account_id}"
                )
            run_id = str(existing[0])
            logger.info(f"Reusing existing provisioning_run {run_id} for account {account_id}")
            return run_id


@activity.defn
async def activate_via_calix(account_id: str, run_id: str) -> str:
    """
    Hand the activation off to Calix and return the job_id we'll later
    correlate the webhook against.

    STUB: returns a synthetic job_id and writes it to provisioning_run.
    When the real Calix client lands, this activity:
      1. Looks up the account's service_location for the address.
      2. POSTs the activation request to Calix's provisioning API.
      3. Pulls the job_id out of the response.
      4. Stores it on provisioning_run.calix_job_id (audit + webhook key).
    Signature and return shape stay the same.
    """
    # TODO(calix): replace with real Calix API call. Probable shape:
    #   POST {CALIX_API}/provisioning/jobs
    #     { customer_id, service_address, service_profile_id }
    #   -> 202 { job_id, status: "pending" }
    calix_job_id = f"calix-stub-{uuid.uuid4().hex[:12]}"

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """UPDATE provisioning_run
                      SET calix_job_id = %s, updated_at = now()
                    WHERE id = %s""",
                (calix_job_id, run_id),
            )
            # Audit row.
            await cur.execute(
                """INSERT INTO activity
                       (account_id, actor, action, entity_type, entity_id, details)
                   VALUES (%s, 'provisioning-workflow', 'activate', 'account', %s,
                           %s::jsonb)""",
                (
                    account_id,
                    account_id,
                    f'{{"calix_job_id": "{calix_job_id}", "stub": true}}',
                ),
            )
            await conn.commit()

    logger.info(f"[calix-stub] activated account {account_id}, job_id={calix_job_id}")
    return calix_job_id


@activity.defn
async def send_welcome_email(account_id: str) -> StageResult:
    """Send welcome email via the communications template API."""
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

    if not recipient:
        logger.warning(f"[provisioning] No contact email for account {account_id}; skipping welcome")
        return StageResult(success=True, detail="no email on file")

    # Call the internal API to send via template (best-effort)
    payload = json.dumps({
        "template_key": "provisioning.welcome",
        "context": {
            "customer_name": "",
            "account_number": account_id,
            "support_email": "",
            "bills_from_name": "",
        },
        "to": recipient,
        "account_id": account_id,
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
        logger.info(f"[provisioning] Welcome email queued for {recipient}")
    except urllib.error.HTTPError as exc:
        logger.error(f"[provisioning] Failed to send welcome email HTTP {exc.code}: {exc.read().decode('utf-8', errors='replace')}")
    except Exception as exc:
        logger.error(f"[provisioning] Failed to send welcome email: {exc}")

    return StageResult(success=True, detail=f"sent to {recipient}")


@activity.defn
async def mark_account_active(account_id: str) -> StageResult:
    """Final step: account.status='active', activated_at=now()."""
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """UPDATE account
                      SET status = 'active', activated_at = now(),
                          updated_at = now()
                    WHERE id = %s AND status != 'active'
                    RETURNING id""",
                (account_id,),
            )
            row = await cur.fetchone()

            # Audit row regardless (covers re-runs).
            await cur.execute(
                """INSERT INTO activity
                       (account_id, actor, action, entity_type, entity_id, details)
                   VALUES (%s, 'provisioning-workflow', 'activate-account',
                           'account', %s, '{}'::jsonb)""",
                (account_id, account_id),
            )
            await conn.commit()

    if row:
        logger.info(f"Account {account_id} marked active")
        return StageResult(success=True, detail="activated")
    return StageResult(success=True, detail="already active")


@activity.defn
async def record_provisioning_stage(run_id: str, stage: str) -> None:
    """Advance provisioning_run.current_stage."""
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """UPDATE provisioning_run
                      SET current_stage = %s, updated_at = now()
                    WHERE id = %s""",
                (stage, run_id),
            )
            await conn.commit()
    logger.info(f"provisioning_run {run_id} -> stage={stage}")


@activity.defn
async def resolve_provisioning_run(run_id: str, resolution: str) -> None:
    """Mark provisioning_run completed with a resolution reason."""
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """UPDATE provisioning_run
                      SET status = 'completed',
                          resolution = %s,
                          resolved_at = now(),
                          updated_at = now()
                    WHERE id = %s AND status = 'running'""",
                (resolution, run_id),
            )
            await conn.commit()
    logger.info(f"provisioning_run {run_id} resolved: {resolution}")
