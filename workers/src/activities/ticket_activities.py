"""
Ticket-creation activity called by other workflows.

Used so a workflow side-effect (provisioning kicked off, account
suspended for non-payment, etc.) can open a ticket for operator
follow-up without going through the API. Bypassing the API is fine
here because the workflow's audit trail already records the event;
the ticket is just a human-friendly inbox entry.

SLA deadlines are computed the same way the API does in
api/src/routes/tickets.ts:computeSlaDeadlines -- kept in sync by
re-deriving from priority. If those defaults ever drift, fix both
or pull them into a shared config table.
"""

from __future__ import annotations

import logging
import os
from datetime import datetime, timedelta, timezone

import psycopg
from temporalio import activity

DATABASE_URL = os.environ.get(
    "DATABASE_URL", "postgresql://conduit:conduit@localhost:5432/conduit"
)

logger = logging.getLogger("conduit.ticket-activity")

# Must mirror SLA_DEFAULTS in api/src/routes/tickets.ts. Tuples are
# (response_minutes, resolution_minutes).
_SLA_DEFAULTS = {
    "urgent": (15, 240),
    "high": (60, 1440),
    "normal": (240, 2880),
    "low": (1440, 7200),
}


@activity.defn
async def open_ticket_for_workflow(params: dict) -> str:
    """
    Open a ticket triggered by a workflow side-effect.

    Params (all required unless noted):
      - account_id:    UUID
      - type:          one of the ticket_type enum
      - subject:       short summary
      - description:   longer body (optional)
      - priority:      one of low/normal/high/urgent (default normal)
      - assigned_queue: routing hint (e.g. 'field-ops', 'billing')

    Returns the new ticket UUID. Source is hard-coded to 'workflow';
    opened_by is hard-coded to 'workflow' (the activity has no JWT
    context the way the API does).
    """
    account_id = params["account_id"]
    ticket_type = params["type"]
    subject = params["subject"]
    description = params.get("description")
    priority = params.get("priority", "normal")
    assigned_queue = params.get("assigned_queue")

    resp_min, reso_min = _SLA_DEFAULTS.get(priority, _SLA_DEFAULTS["normal"])
    now = datetime.now(timezone.utc)
    response_due = now + timedelta(minutes=resp_min)
    resolution_due = now + timedelta(minutes=reso_min)

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            # ticket_number: TKT-YYYYMM-NNNNNN via the shared sequence
            await cur.execute("SELECT nextval('ticket_number_seq')")
            seq_row = await cur.fetchone()
            if seq_row is None:
                raise RuntimeError("ticket_number_seq nextval returned no row")
            seq = seq_row[0]
            yyyymm = now.strftime("%Y%m")
            ticket_number = f"TKT-{yyyymm}-{seq:06d}"

            await cur.execute(
                """INSERT INTO ticket (
                       ticket_number, account_id,
                       type, status, priority, source,
                       subject, description,
                       assigned_queue,
                       sla_response_due, sla_resolution_due,
                       opened_by, opened_at)
                   VALUES (%s, %s,
                           %s, %s, %s, 'workflow',
                           %s, %s,
                           %s,
                           %s, %s,
                           'workflow', %s)
                   RETURNING id""",
                (
                    ticket_number, account_id,
                    ticket_type,
                    "assigned" if assigned_queue else "new",
                    priority,
                    subject, description,
                    assigned_queue,
                    response_due, resolution_due,
                    now,
                ),
            )
            row = await cur.fetchone()
            if row is None:
                raise RuntimeError("ticket insert returned no row")
            ticket_id = str(row[0])
            await conn.commit()

    logger.info(
        f"Workflow-opened ticket {ticket_number} (id={ticket_id}) for account {account_id} "
        f"-- type={ticket_type} priority={priority} queue={assigned_queue}"
    )

    # NB: we deliberately do NOT start a SlaMonitorWorkflow from inside
    # another workflow. The caller workflow (ProvisioningWorkflow,
    # DunningWorkflow) is on a different concern -- its lifecycle is
    # already managed by Temporal. The SLA monitor for these tickets
    # gets started by the API only when a ticket is opened via
    # POST /tickets. If we want the SLA monitor on workflow-opened
    # tickets too, the cleanest path is a tiny periodic worker that
    # scans for unmonitored tickets and starts the workflow. Leaving
    # that for later -- workflow-opened tickets are typically
    # operator-targeted internals that get picked up quickly.

    return ticket_id
