"""
DunningWorkflow integration tests using Temporal time-skipping.

What Temporal time-skipping gives us: a sandboxed Temporal server where
workflow timers complete instantly rather than waiting wall-clock time.
A 60-day dunning chain ran in ~50ms on a baseline run.

What's REAL in these tests vs faked:
  - Real: Postgres state changes (account.status, dunning_run rows,
    communication rows, etc). The activities hit the actual dev DB.
  - Real: workflow logic, signal handling, timer ordering.
  - Faked: time. workflow.sleep(timedelta(days=60)) returns instantly.

Each test:
  1. Seeds an account + invoice via the conftest helpers.
  2. Starts a fresh Worker on a per-test task queue.
  3. Runs DunningWorkflow with the full default day offsets (5/15/30/60).
  4. Optionally signals payment_received mid-flight.
  5. Asserts DB state at completion.
"""

from __future__ import annotations

import uuid

import psycopg
import pytest
from temporalio.worker import Worker

from src.activities.dunning_activities import (
    cancel_account,
    check_invoice_paid,
    create_dunning_run,
    record_dunning_event,
    resolve_dunning_run,
    send_formal_notice,
    send_payment_reminder,
    suspend_service,
)
from src.activities.ticket_activities import open_ticket_for_workflow
from src.workflows.dunning import DunningInput, DunningWorkflow

from tests.conftest import (
    insert_account,
    insert_contact,
    insert_invoice,
    mark_invoice_paid,
)

# All activities the dunning workflow needs registered on the test worker.
DUNNING_ACTIVITIES = [
    create_dunning_run,
    check_invoice_paid,
    send_payment_reminder,
    send_formal_notice,
    suspend_service,
    cancel_account,
    record_dunning_event,
    resolve_dunning_run,
    # Phase 5.5: DunningWorkflow now opens a tier1 ticket on suspend.
    open_ticket_for_workflow,
]


async def _fetch_dunning_run(
    conn: psycopg.AsyncConnection, invoice_id: str
) -> dict | None:
    """Pull the (at most one) dunning_run row for an invoice."""
    async with conn.cursor() as cur:
        await cur.execute(
            """SELECT id, current_stage, status, resolution
                 FROM dunning_run
                WHERE invoice_id = %s""",
            (invoice_id,),
        )
        row = await cur.fetchone()
        if row is None:
            return None
        return {
            "id": str(row[0]),
            "current_stage": row[1],
            "status": row[2],
            "resolution": row[3],
        }


async def _fetch_account_status(conn: psycopg.AsyncConnection, account_id: str) -> str:
    async with conn.cursor() as cur:
        await cur.execute("SELECT status FROM account WHERE id = %s", (account_id,))
        row = await cur.fetchone()
        assert row is not None
        return row[0]


async def _count_communications(
    conn: psycopg.AsyncConnection, invoice_id: str
) -> int:
    async with conn.cursor() as cur:
        await cur.execute(
            "SELECT count(*) FROM communication WHERE invoice_id = %s",
            (invoice_id,),
        )
        row = await cur.fetchone()
        assert row is not None
        return row[0]


@pytest.mark.asyncio
async def test_full_chain_to_abandoned(temporal_env, db: psycopg.AsyncConnection):
    """No payment ever arrives. Every stage fires, account ends cancelled."""
    account_id = await insert_account(db)
    await insert_contact(db, account_id)
    invoice_id = await insert_invoice(db, account_id)

    task_queue = f"test-dunning-{uuid.uuid4().hex[:8]}"
    async with Worker(
        temporal_env.client,
        task_queue=task_queue,
        workflows=[DunningWorkflow],
        activities=DUNNING_ACTIVITIES,
    ):
        result = await temporal_env.client.execute_workflow(
            DunningWorkflow.run,
            DunningInput(invoice_id=invoice_id, account_id=account_id),
            id=f"dunning-{invoice_id}",
            task_queue=task_queue,
        )

    assert result["resolution"] == "abandoned"
    assert result["final_stage"] == "account_cancelled"

    run = await _fetch_dunning_run(db, invoice_id)
    assert run is not None
    assert run["status"] == "completed"
    assert run["resolution"] == "abandoned"
    assert run["current_stage"] == "account_cancelled"

    # Account walked through suspend -> cancel.
    assert await _fetch_account_status(db, account_id) == "cancelled"

    # Two communications: reminder (day 5) + formal notice (day 15).
    # The suspend/cancel activities write to `activity`, not `communication`.
    assert await _count_communications(db, invoice_id) == 2


@pytest.mark.asyncio
async def test_signal_short_circuits_before_reminder(
    temporal_env, db: psycopg.AsyncConnection
):
    """
    Pay immediately. The wait_condition on payment_received should fire
    before the day-5 timer expires, so no reminder gets sent and the
    account stays active.
    """
    account_id = await insert_account(db)
    await insert_contact(db, account_id)
    invoice_id = await insert_invoice(db, account_id)

    task_queue = f"test-dunning-{uuid.uuid4().hex[:8]}"
    async with Worker(
        temporal_env.client,
        task_queue=task_queue,
        workflows=[DunningWorkflow],
        activities=DUNNING_ACTIVITIES,
    ):
        handle = await temporal_env.client.start_workflow(
            DunningWorkflow.run,
            DunningInput(invoice_id=invoice_id, account_id=account_id),
            id=f"dunning-{invoice_id}",
            task_queue=task_queue,
        )
        # Pay before the day-5 timer fires. Order matters: signal first
        # so the workflow's wait_condition sees the flag flip.
        await mark_invoice_paid(db, invoice_id)
        await handle.signal(DunningWorkflow.payment_received)
        result = await handle.result()

    assert result["resolution"] == "paid"
    assert result["final_stage"] == "started"  # never advanced past start

    # No reminders, no suspension, account stays active.
    assert await _count_communications(db, invoice_id) == 0
    assert await _fetch_account_status(db, account_id) == "active"


@pytest.mark.asyncio
async def test_db_check_catches_missed_signal(
    temporal_env, db: psycopg.AsyncConnection
):
    """
    Belt-and-suspenders: the workflow doesn't get the signal (e.g. the
    webhook crashed mid-flight), but the invoice DOES get marked paid
    in the DB. The check_invoice_paid activity at each wake-up should
    catch it and end the workflow cleanly.

    We simulate by marking the invoice paid without sending the signal.
    The reminder timer (5 days) fires, then check_invoice_paid sees the
    paid status and short-circuits.
    """
    account_id = await insert_account(db)
    await insert_contact(db, account_id)
    invoice_id = await insert_invoice(db, account_id)

    task_queue = f"test-dunning-{uuid.uuid4().hex[:8]}"
    async with Worker(
        temporal_env.client,
        task_queue=task_queue,
        workflows=[DunningWorkflow],
        activities=DUNNING_ACTIVITIES,
    ):
        handle = await temporal_env.client.start_workflow(
            DunningWorkflow.run,
            DunningInput(invoice_id=invoice_id, account_id=account_id),
            id=f"dunning-{invoice_id}",
            task_queue=task_queue,
        )
        # Mark paid but do NOT signal. The day-5 timer fires, then
        # check_invoice_paid notices and the workflow resolves.
        await mark_invoice_paid(db, invoice_id)
        result = await handle.result()

    assert result["resolution"] == "paid"
    assert result["final_stage"] == "started"
    assert await _fetch_account_status(db, account_id) == "active"


@pytest.mark.asyncio
async def test_compressed_offsets_run_full_chain_fast(
    temporal_env, db: psycopg.AsyncConnection
):
    """
    Sanity check the float-day-offsets path we widened DunningInput for.
    Run the full chain with zero-day offsets -- timers should be effectively
    instant and the workflow walks straight through to abandoned.
    """
    account_id = await insert_account(db)
    await insert_contact(db, account_id)
    invoice_id = await insert_invoice(db, account_id)

    task_queue = f"test-dunning-{uuid.uuid4().hex[:8]}"
    async with Worker(
        temporal_env.client,
        task_queue=task_queue,
        workflows=[DunningWorkflow],
        activities=DUNNING_ACTIVITIES,
    ):
        result = await temporal_env.client.execute_workflow(
            DunningWorkflow.run,
            DunningInput(
                invoice_id=invoice_id,
                account_id=account_id,
                reminder_days=0.0,
                notice_days=0.0,
                suspend_days=0.0,
                cancel_days=0.0,
            ),
            id=f"dunning-{invoice_id}",
            task_queue=task_queue,
        )

    assert result["resolution"] == "abandoned"
    assert result["final_stage"] == "account_cancelled"
    assert await _fetch_account_status(db, account_id) == "cancelled"
