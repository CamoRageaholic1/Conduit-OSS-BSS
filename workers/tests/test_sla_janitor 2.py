"""
SlaJanitorWorkflow integration tests.

Real Postgres, time-skipping Temporal. Each test inserts tickets directly
(bypassing the API), runs the janitor, and asserts on the result dict and on
which sla-{id} workflow handles are visible in the Temporal cluster.

Cleanup: any SlaMonitorWorkflow started by the janitor is terminated after
each test so it doesn't pollute the session-scoped Temporal environment.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import psycopg
import pytest
from temporalio.client import WorkflowHandle
from temporalio.exceptions import RPCError
from temporalio.worker import Worker

from src.activities.sla_activities import check_ticket_state, record_sla_breach
from src.activities.sla_janitor_activities import find_unmonitored_tickets
from src.workflows.sla_janitor import SlaJanitorWorkflow
from src.workflows.sla_monitor import SlaMonitorInput, SlaMonitorWorkflow

from tests.conftest import insert_account, insert_ticket

JANITOR_ACTIVITIES = [find_unmonitored_tickets]
SLA_ACTIVITIES = [check_ticket_state, record_sla_breach]


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _future_deadlines(response_minutes: int = 60, resolution_minutes: int = 1440) -> tuple[str, str]:
    now = datetime.now(timezone.utc)
    return (
        _iso(now + timedelta(minutes=response_minutes)),
        _iso(now + timedelta(minutes=resolution_minutes)),
    )


async def _terminate_if_running(handle: WorkflowHandle) -> None:
    """Terminate a workflow if it is still running; ignore if already done."""
    try:
        desc = await handle.describe()
        if desc.status is not None and desc.status.name in ("RUNNING", "CONTINUED_AS_NEW"):
            await handle.terminate()
    except RPCError:
        pass


@pytest.mark.asyncio
async def test_happy_path_starts_missing_monitors(
    temporal_env, db: psycopg.AsyncConnection
):
    """Three tickets with no monitors. Janitor must start all three."""
    account_id = await insert_account(db)
    ticket_ids = [
        await insert_ticket(db, account_id, response_minutes=60, resolution_minutes=1440)
        for _ in range(3)
    ]

    task_queue = f"test-janitor-{uuid.uuid4().hex[:8]}"

    async with Worker(
        temporal_env.client,
        task_queue=task_queue,
        workflows=[SlaJanitorWorkflow, SlaMonitorWorkflow],
        activities=JANITOR_ACTIVITIES + SLA_ACTIVITIES,
    ):
        result = await temporal_env.client.execute_workflow(
            SlaJanitorWorkflow.run,
            id=f"janitor-{uuid.uuid4().hex[:8]}",
            task_queue=task_queue,
        )

    assert result["scanned"] == 3
    assert result["started"] == 3
    assert result["already_running"] == 0

    # Each child workflow must be visible in the cluster.
    for tid in ticket_ids:
        handle = temporal_env.client.get_workflow_handle(f"sla-{tid}")
        desc = await handle.describe()
        assert desc is not None

    # Cleanup spawned monitors.
    for tid in ticket_ids:
        await _terminate_if_running(temporal_env.client.get_workflow_handle(f"sla-{tid}"))


@pytest.mark.asyncio
async def test_already_running_is_counted_not_duplicated(
    temporal_env, db: psycopg.AsyncConnection
):
    """Two tickets; one monitor pre-started. Janitor starts 1, skips 1."""
    account_id = await insert_account(db)
    tid_a = await insert_ticket(db, account_id, response_minutes=60, resolution_minutes=1440)
    tid_b = await insert_ticket(db, account_id, response_minutes=60, resolution_minutes=1440)

    response_due, resolution_due = _future_deadlines()

    task_queue = f"test-janitor-{uuid.uuid4().hex[:8]}"

    async with Worker(
        temporal_env.client,
        task_queue=task_queue,
        workflows=[SlaJanitorWorkflow, SlaMonitorWorkflow],
        activities=JANITOR_ACTIVITIES + SLA_ACTIVITIES,
    ):
        # Pre-start monitor for tid_a.
        await temporal_env.client.start_workflow(
            SlaMonitorWorkflow.run,
            SlaMonitorInput(
                ticket_id=tid_a,
                response_due=response_due,
                resolution_due=resolution_due,
            ),
            id=f"sla-{tid_a}",
            task_queue=task_queue,
        )

        result = await temporal_env.client.execute_workflow(
            SlaJanitorWorkflow.run,
            id=f"janitor-{uuid.uuid4().hex[:8]}",
            task_queue=task_queue,
        )

    assert result["started"] == 1
    assert result["already_running"] == 1
    assert result["scanned"] == 2

    await _terminate_if_running(temporal_env.client.get_workflow_handle(f"sla-{tid_a}"))
    await _terminate_if_running(temporal_env.client.get_workflow_handle(f"sla-{tid_b}"))


@pytest.mark.asyncio
async def test_nothing_to_do_empty_db(temporal_env, db: psycopg.AsyncConnection):
    """No tickets at all. Janitor reports all zeros."""
    task_queue = f"test-janitor-{uuid.uuid4().hex[:8]}"

    async with Worker(
        temporal_env.client,
        task_queue=task_queue,
        workflows=[SlaJanitorWorkflow, SlaMonitorWorkflow],
        activities=JANITOR_ACTIVITIES + SLA_ACTIVITIES,
    ):
        result = await temporal_env.client.execute_workflow(
            SlaJanitorWorkflow.run,
            id=f"janitor-{uuid.uuid4().hex[:8]}",
            task_queue=task_queue,
        )

    assert result == {"scanned": 0, "started": 0, "already_running": 0}


@pytest.mark.asyncio
async def test_terminal_status_ticket_not_scanned(
    temporal_env, db: psycopg.AsyncConnection
):
    """A resolved ticket must not appear in the janitor's scan results."""
    account_id = await insert_account(db)
    tid = await insert_ticket(db, account_id, response_minutes=60, resolution_minutes=1440)

    # Flip to resolved before the janitor runs.
    async with db.cursor() as cur:
        await cur.execute(
            """UPDATE ticket
                  SET status = 'resolved',
                      first_response_at = now(),
                      resolved_at = now()
                WHERE id = %s""",
            (tid,),
        )
    await db.commit()

    task_queue = f"test-janitor-{uuid.uuid4().hex[:8]}"

    async with Worker(
        temporal_env.client,
        task_queue=task_queue,
        workflows=[SlaJanitorWorkflow, SlaMonitorWorkflow],
        activities=JANITOR_ACTIVITIES + SLA_ACTIVITIES,
    ):
        result = await temporal_env.client.execute_workflow(
            SlaJanitorWorkflow.run,
            id=f"janitor-{uuid.uuid4().hex[:8]}",
            task_queue=task_queue,
        )

    assert result["scanned"] == 0
    assert result["started"] == 0
