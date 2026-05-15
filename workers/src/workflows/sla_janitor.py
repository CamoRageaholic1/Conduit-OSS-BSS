"""
SLA Janitor Workflow -- one-shot scan that starts missing SlaMonitorWorkflows.

Designed to be kicked periodically by a Temporal Schedule (every 5 minutes).
Each run: query open tickets, skip those that already have a running monitor,
start the rest as child workflows with ABANDON close policy so they outlive
the janitor.

Production schedule registration (operator-managed at deploy time):

    temporal schedule create \\
      --schedule-id sla-janitor \\
      --workflow-id sla-janitor-trigger \\
      --workflow-type SlaJanitorWorkflow \\
      --task-queue conduit-main \\
      --interval 5m \\
      --address localhost:7233
"""

from __future__ import annotations

from datetime import timedelta

from temporalio import workflow
from temporalio.common import RetryPolicy, WorkflowIDReusePolicy
from temporalio.exceptions import WorkflowAlreadyStartedError
from temporalio.workflow import ParentClosePolicy

with workflow.unsafe.imports_passed_through():
    from src.activities.sla_janitor_activities import find_unmonitored_tickets
    from src.workflows.sla_monitor import SlaMonitorInput, SlaMonitorWorkflow


@workflow.defn
class SlaJanitorWorkflow:
    """Periodic janitor that ensures every open ticket has a running SLA monitor."""

    @workflow.run
    async def run(self) -> dict:
        tickets: list[dict] = await workflow.execute_activity(
            find_unmonitored_tickets,
            start_to_close_timeout=timedelta(seconds=30),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )

        started = 0
        already_running = 0

        for t in tickets:
            workflow_id = f"sla-{t['ticket_id']}"
            try:
                await workflow.start_child_workflow(
                    SlaMonitorWorkflow.run,
                    SlaMonitorInput(
                        ticket_id=t["ticket_id"],
                        response_due=t["response_due"],
                        resolution_due=t["resolution_due"],
                    ),
                    id=workflow_id,
                    parent_close_policy=ParentClosePolicy.ABANDON,
                    # REJECT_DUPLICATE raises WorkflowAlreadyStartedError when
                    # a workflow with this ID is already running -- exactly what
                    # we want so we can count and skip without touching the live monitor.
                    id_reuse_policy=WorkflowIDReusePolicy.REJECT_DUPLICATE,
                )
                started += 1
            except WorkflowAlreadyStartedError:
                already_running += 1

        workflow.logger.info(
            f"SLA janitor: scanned={len(tickets)} started={started} "
            f"already_running={already_running}"
        )
        return {
            "scanned": len(tickets),
            "started": started,
            "already_running": already_running,
        }
