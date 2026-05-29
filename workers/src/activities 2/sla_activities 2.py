"""
SLA monitoring activities for the ticketing layer.

Companion to SlaMonitorWorkflow. Two activities:

  - check_ticket_state(ticket_id) -- DB poll: did the ticket meet the
    deadline? Returns the current status + lifecycle timestamps so the
    workflow can decide whether to fire a breach alert.

  - record_sla_breach(ticket_id, kind) -- writes the breach to the
    activity audit table + appends an internal ticket_comment so an
    operator scrolling the thread sees "SLA breached at 04:30 UTC --
    response window blew" without having to cross-reference logs.

`kind` is one of:
  "response"   -- the customer never got an operator reply in time
  "resolution" -- the work never got finished in time

Real alerting (PagerDuty, Slack, email) lives behind a TODO -- this
activity just records the breach to the DB so the admin UI can show
"SLA missed" badges and reporting can aggregate later.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass

import psycopg
from temporalio import activity

DATABASE_URL = os.environ.get(
    "DATABASE_URL", "postgresql://conduit:conduit@localhost:5432/conduit"
)

logger = logging.getLogger("conduit.sla")


@dataclass
class TicketState:
    ticket_id: str
    status: str
    first_response_at: str | None
    resolved_at: str | None
    closed_at: str | None


@activity.defn
async def check_ticket_state(ticket_id: str) -> dict:
    """Return current status + lifecycle timestamps for a ticket."""
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """SELECT status, first_response_at, resolved_at, closed_at,
                          account_id
                     FROM ticket WHERE id = %s""",
                (ticket_id,),
            )
            row = await cur.fetchone()
            if row is None:
                # Deleted ticket? Treat as already resolved so the
                # workflow stops chasing it.
                logger.warning(f"check_ticket_state: ticket {ticket_id} not found")
                return {
                    "status": "closed",
                    "first_response_at": None,
                    "resolved_at": None,
                    "closed_at": None,
                    "account_id": None,
                }
            return {
                "status": row[0],
                "first_response_at": row[1].isoformat() if row[1] else None,
                "resolved_at": row[2].isoformat() if row[2] else None,
                "closed_at": row[3].isoformat() if row[3] else None,
                "account_id": str(row[4]) if row[4] else None,
            }


@activity.defn
async def record_sla_breach(params: dict) -> None:
    """
    Record an SLA breach.

    Params:
      - ticket_id:   UUID string
      - kind:        'response' | 'resolution'
      - account_id:  UUID string, optional (skip account-scoped audit if missing)
    """
    ticket_id = params["ticket_id"]
    kind = params["kind"]
    account_id = params.get("account_id")

    body = (
        f"SLA breach: ticket failed to {'receive a first response' if kind == 'response' else 'be resolved'} "
        f"within the configured window. Auto-recorded by SlaMonitorWorkflow."
    )

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            # Internal comment on the ticket thread for operator visibility.
            await cur.execute(
                """INSERT INTO ticket_comment
                       (ticket_id, author, body, is_customer_visible)
                   VALUES (%s, 'sla-monitor', %s, false)""",
                (ticket_id, body),
            )

            # Audit row (account-scoped if we have one).
            if account_id:
                await cur.execute(
                    """INSERT INTO activity
                           (account_id, actor, action, entity_type,
                            entity_id, details)
                       VALUES (%s, 'sla-monitor', 'sla_breach', 'ticket', %s,
                               %s::jsonb)""",
                    (account_id, ticket_id, f'{{"kind": "{kind}"}}'),
                )
            await conn.commit()

    # TODO(alerting): integrate PagerDuty / Slack / email here. For now
    # the DB record is the source of truth; operators see it in the
    # ticket thread and on per-account activity views.
    logger.warning(f"SLA breach recorded: ticket={ticket_id} kind={kind}")
