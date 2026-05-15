"""
SLA Monitor Workflow -- watches a single ticket's two SLA deadlines and
records breaches if they pass without the ticket transitioning.

Lifecycle:
  POST /tickets    (API)            -> create ticket row
                                       start SlaMonitorWorkflow with
                                       workflow_id = "sla-{ticket_id}",
                                       passing response_due + resolution_due
                                       as ISO date strings.

  Workflow:
     wait until response_due
     check ticket state
       if first_response_at is null -> record breach (kind='response')
     wait until resolution_due
     check ticket state
       if resolved_at is null -> record breach (kind='resolution')
     done.

  Anywhere in there, a `ticket_resolved` signal short-circuits the
  workflow (POST /tickets/:id/transition to resolved/closed fires it).

Why per-ticket (vs a single global periodic scanner):
  - Each ticket gets a clean, observable workflow in the Temporal UI
  - No giant SELECT-all-open-tickets every minute
  - At ISP support volume (10-100 tickets/day) the workflow count is
    trivial; Temporal handles 100k+ sleeping workflows easily

Tickets opened via workflow side-effects (DunningWorkflow,
ProvisioningWorkflow using open_ticket_for_workflow) do not start their
own SlaMonitorWorkflow at creation time (see ticket_activities.py). Those
tickets are picked up by SlaJanitorWorkflow on its next scheduled pass
(every 5 minutes in production), which starts any missing sla-{id}
monitors.

Determinism:
  - All side effects (DB reads/writes, alert delivery) live in activities
  - Sleep durations are computed from the workflow input, not current
    time, so re-execution is deterministic
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from temporalio import workflow
from temporalio.common import RetryPolicy

with workflow.unsafe.imports_passed_through():
    from src.activities.sla_activities import (
        check_ticket_state,
        record_sla_breach,
    )


@dataclass
class SlaMonitorInput:
    ticket_id: str
    # ISO 8601 absolute deadlines, computed at ticket creation by the
    # API layer (see api/src/routes/tickets.ts:computeSlaDeadlines).
    response_due: str       # e.g. "2026-05-15T21:26:12.753Z"
    resolution_due: str     # e.g. "2026-05-17T17:26:12.753Z"


# Statuses that mean "ticket is done, stop monitoring".
TERMINAL_STATUSES = {"resolved", "closed"}


def _parse_iso(s: str) -> datetime:
    """Parse an ISO 8601 string Temporal-determinism-safe."""
    # Replace 'Z' suffix for fromisoformat compatibility on older Pythons
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


@workflow.defn
class SlaMonitorWorkflow:
    """Per-ticket SLA monitor. One instance per ticket; workflow_id = sla-{id}."""

    def __init__(self) -> None:
        self._resolved = False

    @workflow.signal
    def ticket_resolved(self) -> None:
        """Sent by the API when a ticket transitions to resolved/closed."""
        self._resolved = True

    @workflow.query
    def is_resolved(self) -> bool:
        return self._resolved

    @workflow.run
    async def run(self, input: SlaMonitorInput) -> dict:
        workflow.logger.info(
            f"SLA monitor started for ticket {input.ticket_id}; "
            f"response_due={input.response_due} resolution_due={input.resolution_due}"
        )

        # Compute waits relative to workflow.now() so re-execution is
        # deterministic. workflow.now() is the (replayable) "current time"
        # Temporal hands the workflow.
        now = workflow.now()
        response_due = _parse_iso(input.response_due)
        resolution_due = _parse_iso(input.resolution_due)

        breached_response = False
        breached_resolution = False

        # ── Stage 1: wait until response_due ──
        wait_response = max(timedelta(0), response_due - now)
        if not await self._sleep_or_resolved(wait_response):
            state = await self._check_state(input.ticket_id)
            if state["first_response_at"] is None and state["status"] not in TERMINAL_STATUSES:
                await self._record_breach(
                    input.ticket_id, "response", state.get("account_id")
                )
                breached_response = True

        # ── Stage 2: wait until resolution_due ──
        # Recompute relative to NOW so we wait the right additional amount.
        now2 = workflow.now()
        wait_resolution = max(timedelta(0), resolution_due - now2)
        if not await self._sleep_or_resolved(wait_resolution):
            state = await self._check_state(input.ticket_id)
            if state["resolved_at"] is None and state["status"] not in TERMINAL_STATUSES:
                await self._record_breach(
                    input.ticket_id, "resolution", state.get("account_id")
                )
                breached_resolution = True

        return {
            "ticket_id": input.ticket_id,
            "breached_response": breached_response,
            "breached_resolution": breached_resolution,
            "resolved_by_signal": self._resolved,
        }

    # ── helpers ────────────────────────────────

    async def _sleep_or_resolved(self, duration: timedelta) -> bool:
        """
        Sleep up to `duration`, returning early if ticket_resolved fires.
        Returns True if the ticket was resolved during the wait (caller
        should short-circuit).
        """
        if self._resolved:
            return True
        if duration <= timedelta(0):
            return self._resolved
        try:
            await workflow.wait_condition(
                lambda: self._resolved, timeout=duration,
            )
        except TimeoutError:
            return False
        return True

    async def _check_state(self, ticket_id: str) -> dict:
        return await workflow.execute_activity(
            check_ticket_state,
            arg=ticket_id,
            start_to_close_timeout=timedelta(seconds=15),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )

    async def _record_breach(
        self, ticket_id: str, kind: str, account_id: str | None,
    ) -> None:
        await workflow.execute_activity(
            record_sla_breach,
            arg={
                "ticket_id": ticket_id,
                "kind": kind,
                "account_id": account_id,
            },
            start_to_close_timeout=timedelta(seconds=15),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )
