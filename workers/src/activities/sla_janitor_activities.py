"""
SLA Janitor activity -- finds open tickets that lack a running SLA monitor.

Called by SlaJanitorWorkflow. The workflow then starts missing SlaMonitorWorkflows.
"""

from __future__ import annotations

import os
from datetime import timezone

import psycopg
from temporalio import activity

DATABASE_URL = os.environ.get(
    "DATABASE_URL", "postgresql://conduit:conduit@localhost:5432/conduit"
)

_QUERY = """
    SELECT id, sla_response_due, sla_resolution_due
      FROM ticket
     WHERE status NOT IN ('resolved', 'closed', 'cancelled')
       AND (
         (first_response_at IS NULL AND sla_response_due > now())
         OR (resolved_at IS NULL AND sla_resolution_due > now())
       )
"""


@activity.defn
async def find_unmonitored_tickets() -> list[dict]:
    """
    Return open tickets whose SLA deadlines are still in the future.

    The caller (SlaJanitorWorkflow) checks which of these already have a
    running sla-{id} workflow and starts the missing ones.

    Returns list of dicts: ticket_id (str), response_due (ISO-8601+Z),
    resolution_due (ISO-8601+Z).
    """
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(_QUERY)
            rows = await cur.fetchall()

    return [
        {
            "ticket_id": str(row[0]),
            "response_due": row[1].astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
            "resolution_due": row[2].astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        for row in rows
    ]
