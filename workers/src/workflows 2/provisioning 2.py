"""
Account Provisioning Workflow -- new-customer onboarding orchestration.

Triggered by POST /api/v1/accounts/order. Walks an order from intake
through service activation. Each step writes its progression to
provisioning_run.current_stage so the admin UI can show "Where is this
order?" at a glance.

Stage timeline:
  start            -> create_account_from_order  (account in 'lead' status)
                      create_provisioning_run    (audit row)
  created          -> activate_via_calix          (returns calix_job_id, STUBBED)
  awaiting_calix   -> wait for calix_activated signal (timeout: 7 days)
  calix_active     -> send_welcome_email
  welcomed         -> mark_account_active         (status -> 'active')
  active           -> resolve_provisioning_run('activated')

Failure paths:
  - Calix signal never arrives within timeout -> resolution='expired',
    operator picks it up in the admin UI
  - Operator manually cancels via Temporal -> resolution='cancelled'

Why a signal for the Calix wait (rather than polling):
  - Calix provisioning can take hours; a poll-every-5-min activity would
    rack up thousands of useless DB writes
  - Webhook -> signal is the cheapest way to keep the workflow durable
    while still waking promptly when activation actually finishes
  - Same pattern as DunningWorkflow's payment_received signal

Workflow ID convention: "provisioning-{account_id}".
"""

from __future__ import annotations

from datetime import timedelta
from dataclasses import dataclass

from temporalio import workflow
from temporalio.common import RetryPolicy

with workflow.unsafe.imports_passed_through():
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


# Default Calix signal timeout. Calix typically completes in hours; we
# wait up to a week before declaring the provisioning expired so an
# operator can intervene.
DEFAULT_CALIX_TIMEOUT_DAYS = 7.0


@dataclass
class ProvisioningInput:
    """Input to the provisioning workflow -- mirrors the order intake API."""
    # Order data passed straight through to create_account_from_order.
    order: dict
    # How long to wait for the Calix activation signal before giving up.
    # Float so tests can compress days into seconds.
    calix_timeout_days: float = DEFAULT_CALIX_TIMEOUT_DAYS


STAGE_CREATED = "created"
STAGE_AWAITING_CALIX = "awaiting_calix"
STAGE_CALIX_ACTIVE = "calix_active"
STAGE_WELCOMED = "welcomed"
STAGE_ACTIVE = "active"

RESOLUTION_ACTIVATED = "activated"
RESOLUTION_EXPIRED = "expired"
RESOLUTION_CANCELLED = "cancelled"


@workflow.defn
class ProvisioningWorkflow:
    """Per-account onboarding pipeline. One workflow per provisioning attempt."""

    def __init__(self) -> None:
        self._calix_activated = False
        self._cancelled = False
        self._stage = STAGE_CREATED

    @workflow.signal
    def calix_activated(self) -> None:
        """The Calix webhook fires this when service goes live."""
        self._calix_activated = True

    @workflow.signal
    def cancel_provisioning(self) -> None:
        """Operator can stop a stuck provisioning from the admin UI."""
        self._cancelled = True

    @workflow.query
    def current_stage(self) -> str:
        return self._stage

    @workflow.run
    async def run(self, input: ProvisioningInput) -> dict:
        workflow_id = workflow.info().workflow_id
        workflow.logger.info(f"Provisioning started: workflow={workflow_id}")

        # Step 1: Create the account from the order intake.
        account_id = await workflow.execute_activity(
            create_account_from_order,
            arg=input.order,
            start_to_close_timeout=timedelta(minutes=2),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )

        # Step 2: Create the audit/idempotency row.
        run_id = await workflow.execute_activity(
            create_provisioning_run,
            args=[account_id, workflow_id],
            start_to_close_timeout=timedelta(seconds=30),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )

        # Step 3: Hand off to Calix.
        await workflow.execute_activity(
            activate_via_calix,
            args=[account_id, run_id],
            start_to_close_timeout=timedelta(minutes=1),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )
        await self._advance(run_id, STAGE_AWAITING_CALIX)

        # Open an install_request ticket for field-ops follow-up.
        # The workflow keeps polling for the Calix signal; the ticket
        # gives an operator the visibility + audit trail that the
        # truck-roll needs scheduling.
        await workflow.execute_activity(
            open_ticket_for_workflow,
            arg={
                "account_id": account_id,
                "type": "install_request",
                "priority": "high",
                "subject": "New service install pending Calix activation",
                "description": (
                    "Provisioning workflow has handed off to Calix and is "
                    "waiting for the calix_activated callback. Schedule a "
                    "tech / verify activation if this doesn't auto-resolve "
                    "within 7 days."
                ),
                "assigned_queue": "field-ops",
            },
            start_to_close_timeout=timedelta(seconds=30),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )

        # Step 4: Wait for the Calix webhook to fire calix_activated.
        # wait_condition fires immediately if EITHER signal flag is set,
        # or times out after calix_timeout_days. We treat cancel + expire
        # identically: workflow ends, account stays in 'lead', operator
        # follows up.
        try:
            await workflow.wait_condition(
                lambda: self._calix_activated or self._cancelled,
                timeout=timedelta(days=input.calix_timeout_days),
            )
        except TimeoutError:
            workflow.logger.warning(
                f"Calix signal never arrived for {account_id} -- expiring"
            )
            return await self._resolve(run_id, RESOLUTION_EXPIRED)

        if self._cancelled:
            workflow.logger.info(f"Provisioning cancelled by operator: {account_id}")
            return await self._resolve(run_id, RESOLUTION_CANCELLED)

        # Step 5: Calix says we're live. Mark stage + welcome + flip account.
        await self._advance(run_id, STAGE_CALIX_ACTIVE)

        await workflow.execute_activity(
            send_welcome_email,
            arg=account_id,
            start_to_close_timeout=timedelta(seconds=30),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )
        await self._advance(run_id, STAGE_WELCOMED)

        await workflow.execute_activity(
            mark_account_active,
            arg=account_id,
            start_to_close_timeout=timedelta(seconds=30),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )
        await self._advance(run_id, STAGE_ACTIVE)

        return await self._resolve(run_id, RESOLUTION_ACTIVATED)

    # ── helpers ──────────────────────────────────────

    async def _advance(self, run_id: str, stage: str) -> None:
        self._stage = stage
        await workflow.execute_activity(
            record_provisioning_stage,
            args=[run_id, stage],
            start_to_close_timeout=timedelta(seconds=15),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )

    async def _resolve(self, run_id: str, resolution: str) -> dict:
        await workflow.execute_activity(
            resolve_provisioning_run,
            args=[run_id, resolution],
            start_to_close_timeout=timedelta(seconds=15),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )
        workflow.logger.info(
            f"Provisioning resolved: run={run_id} resolution={resolution} "
            f"final_stage={self._stage}"
        )
        return {
            "run_id": run_id,
            "resolution": resolution,
            "final_stage": self._stage,
        }
