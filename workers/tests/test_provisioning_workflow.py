"""
ProvisioningWorkflow tests using Temporal time-skipping.

Three scenarios:
  - Happy path: calix_activated signal arrives -> account ends active
  - Calix never responds: timeout fires -> resolution='expired'
  - Operator cancels: cancel_provisioning signal -> resolution='cancelled'
"""

from __future__ import annotations

import uuid

import psycopg
import pytest
from temporalio.worker import Worker

from src.activities.provisioning_activities import (
    activate_via_calix,
    create_account_from_order,
    create_provisioning_run,
    mark_account_active,
    record_provisioning_stage,
    resolve_provisioning_run,
    send_welcome_email,
)
from src.activities.ticket_activities import open_ticket_for_workflow
from src.workflows.provisioning import ProvisioningInput, ProvisioningWorkflow

PROVISIONING_ACTIVITIES = [
    create_account_from_order,
    create_provisioning_run,
    activate_via_calix,
    send_welcome_email,
    mark_account_active,
    record_provisioning_stage,
    resolve_provisioning_run,
    # Phase 5.5: ProvisioningWorkflow now opens an install_request ticket
    # after the Calix activation hand-off. Test workers must register the
    # activity or the workflow fails with NotFoundError.
    open_ticket_for_workflow,
]


def _order(account_number: str | None = None) -> dict:
    """Build a minimal valid order dict for tests."""
    return {
        "account_number": account_number or f"TEST-{uuid.uuid4().hex[:8]}",
        "first_name": "Pat",
        "last_name": "Tester",
        "email": "pat@example.com",
        "phone": "+15555550100",
        "address_line1": "1 Test Way",
        "city": "Limerick",
        "state": "ME",
        "zip": "04048",
        "billing_day": 15,
    }


async def _fetch_provisioning_run(
    conn: psycopg.AsyncConnection, account_number: str
) -> dict | None:
    async with conn.cursor() as cur:
        await cur.execute(
            """SELECT p.id, p.current_stage, p.status, p.resolution, p.calix_job_id
                 FROM provisioning_run p
                 JOIN account a ON p.account_id = a.id
                WHERE a.account_number = %s""",
            (account_number,),
        )
        row = await cur.fetchone()
        if row is None:
            return None
        return {
            "id": str(row[0]),
            "current_stage": row[1],
            "status": row[2],
            "resolution": row[3],
            "calix_job_id": row[4],
        }


async def _fetch_account_status(
    conn: psycopg.AsyncConnection, account_number: str
) -> str:
    async with conn.cursor() as cur:
        await cur.execute(
            "SELECT status FROM account WHERE account_number = %s",
            (account_number,),
        )
        row = await cur.fetchone()
        assert row is not None
        return row[0]


@pytest.mark.asyncio
async def test_happy_path_signal_activates_account(
    temporal_env, db: psycopg.AsyncConnection
):
    """calix_activated arrives -> welcome email + account goes active."""
    order = _order()
    task_queue = f"test-prov-{uuid.uuid4().hex[:8]}"

    async with Worker(
        temporal_env.client,
        task_queue=task_queue,
        workflows=[ProvisioningWorkflow],
        activities=PROVISIONING_ACTIVITIES,
    ):
        handle = await temporal_env.client.start_workflow(
            ProvisioningWorkflow.run,
            ProvisioningInput(order=order, calix_timeout_days=0.001),
            id=f"provisioning-{order['account_number']}",
            task_queue=task_queue,
        )
        # Send the calix_activated signal -- simulates the webhook firing.
        await handle.signal(ProvisioningWorkflow.calix_activated)
        result = await handle.result()

    assert result["resolution"] == "activated"
    assert result["final_stage"] == "active"

    run = await _fetch_provisioning_run(db, order["account_number"])
    assert run is not None
    assert run["status"] == "completed"
    assert run["resolution"] == "activated"
    assert run["calix_job_id"] is not None
    assert run["calix_job_id"].startswith("calix-stub-")

    assert await _fetch_account_status(db, order["account_number"]) == "active"


@pytest.mark.asyncio
async def test_calix_timeout_expires(temporal_env, db: psycopg.AsyncConnection):
    """No signal ever arrives -> resolution='expired', account stays lead."""
    order = _order()
    task_queue = f"test-prov-{uuid.uuid4().hex[:8]}"

    async with Worker(
        temporal_env.client,
        task_queue=task_queue,
        workflows=[ProvisioningWorkflow],
        activities=PROVISIONING_ACTIVITIES,
    ):
        # Tiny timeout -- workflow gives up immediately.
        result = await temporal_env.client.execute_workflow(
            ProvisioningWorkflow.run,
            ProvisioningInput(order=order, calix_timeout_days=0.0),
            id=f"provisioning-{order['account_number']}",
            task_queue=task_queue,
        )

    assert result["resolution"] == "expired"
    assert result["final_stage"] == "awaiting_calix"

    run = await _fetch_provisioning_run(db, order["account_number"])
    assert run is not None
    assert run["status"] == "completed"
    assert run["resolution"] == "expired"
    # Account never made it past lead.
    assert await _fetch_account_status(db, order["account_number"]) == "lead"


@pytest.mark.asyncio
async def test_operator_cancel_signal(
    temporal_env, db: psycopg.AsyncConnection
):
    """cancel_provisioning signal during the Calix wait -> resolution='cancelled'."""
    order = _order()
    task_queue = f"test-prov-{uuid.uuid4().hex[:8]}"

    async with Worker(
        temporal_env.client,
        task_queue=task_queue,
        workflows=[ProvisioningWorkflow],
        activities=PROVISIONING_ACTIVITIES,
    ):
        handle = await temporal_env.client.start_workflow(
            ProvisioningWorkflow.run,
            ProvisioningInput(order=order, calix_timeout_days=7.0),
            id=f"provisioning-{order['account_number']}",
            task_queue=task_queue,
        )
        await handle.signal(ProvisioningWorkflow.cancel_provisioning)
        result = await handle.result()

    assert result["resolution"] == "cancelled"
    assert result["final_stage"] == "awaiting_calix"

    run = await _fetch_provisioning_run(db, order["account_number"])
    assert run is not None
    assert run["resolution"] == "cancelled"
    # Account stays at lead -- cancellation doesn't activate.
    assert await _fetch_account_status(db, order["account_number"]) == "lead"
