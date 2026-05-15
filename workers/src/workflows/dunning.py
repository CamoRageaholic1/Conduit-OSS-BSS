"""
Dunning Workflow -- post-payment-failure escalation.

Triggered by the Stripe webhook when payment_intent.payment_failed fires
for an invoice. Walks the account through a series of timed reminders,
service suspension, and eventual cancellation if payment never arrives.

Stage timeline (configurable per input, but production uses defaults):
  Day  0: workflow starts, dunning_run row created
  Day  5: send_payment_reminder    -- friendly email
  Day 15: send_formal_notice       -- formal past-due notice
  Day 30: suspend_service          -- account.status='suspended', Calix off
  Day 60: cancel_account           -- account.status='cancelled', end of chain

Short-circuit: at any stage the Stripe webhook can fire payment_received
on this workflow (workflow_id = "dunning-<invoice_id>"). The signal
flips a flag; the workflow uses workflow.wait_condition with a timeout
so it wakes immediately on signal arrival instead of finishing the sleep.

Also defensively polls check_invoice_paid at each wake -- the signal
could be missed across worker restarts, but the DB never lies.

Temporal design notes:
  - Deterministic: only workflow.now()/timers, no Date/random.
  - Side effects in activities only.
  - History size: ~12 events max (4 timers + 4 stage activities + setup).
    Nowhere near the 50K event limit; no continueAsNew needed.
  - Idempotency: dunning_run unique index guards against duplicate runs;
    activities use ON CONFLICT or status guards.

Workflow ID convention: "dunning-{invoice_id}". The webhook handler
uses this to signal a running workflow and to refuse to start a duplicate.
"""

from datetime import timedelta
from dataclasses import dataclass

from temporalio import workflow
from temporalio.common import RetryPolicy

with workflow.unsafe.imports_passed_through():
    from src.activities.dunning_activities import (
        create_dunning_run,
        check_invoice_paid,
        send_payment_reminder,
        send_formal_notice,
        suspend_service,
        cancel_account,
        record_dunning_event,
        resolve_dunning_run,
    )
    from src.activities.ticket_activities import open_ticket_for_workflow


# Default stage offsets in days. Override via DunningInput for testing.
DEFAULT_REMINDER_DAYS = 5.0
DEFAULT_NOTICE_DAYS = 15.0
DEFAULT_SUSPEND_DAYS = 30.0
DEFAULT_CANCEL_DAYS = 60.0


@dataclass
class DunningInput:
    invoice_id: str
    account_id: str
    # Day offsets from workflow start; defaults match the production schedule.
    # Floats so integration tests can pass fractional days to compress the
    # 60-day cycle into seconds. Example for a 10-second end-to-end run:
    #   reminder_days=0.0001  # ~8.6 seconds
    #   notice_days=0.0002    # ~17 seconds
    #   suspend_days=0.0003   # ~26 seconds
    #   cancel_days=0.0004    # ~35 seconds
    # Or pass 0 for "fire immediately" -- the wait_condition timeout still
    # honours the payment_received signal, so a zero offset doesn't bypass
    # the short-circuit check.
    reminder_days: float = DEFAULT_REMINDER_DAYS
    notice_days: float = DEFAULT_NOTICE_DAYS
    suspend_days: float = DEFAULT_SUSPEND_DAYS
    cancel_days: float = DEFAULT_CANCEL_DAYS


# Stage names match the dunning_run.current_stage values in migration 005.
STAGE_STARTED = "started"
STAGE_REMINDER = "reminder_sent"
STAGE_NOTICE = "notice_sent"
STAGE_SUSPENDED = "service_suspended"
STAGE_CANCELLED = "account_cancelled"

# Resolution reasons stored on dunning_run.resolution at completion.
RESOLUTION_PAID = "paid"
RESOLUTION_ABANDONED = "abandoned"


@workflow.defn
class DunningWorkflow:
    """Per-invoice dunning escalation. One workflow instance per overdue invoice."""

    def __init__(self) -> None:
        self._payment_received = False
        self._stage = STAGE_STARTED

    @workflow.signal
    def payment_received(self) -> None:
        """Webhook signals this when the invoice gets paid mid-cycle."""
        self._payment_received = True

    @workflow.query
    def current_stage(self) -> str:
        """Operator query: where is this dunning right now?"""
        return self._stage

    @workflow.run
    async def run(self, input: DunningInput) -> dict:
        workflow_id = workflow.info().workflow_id
        workflow.logger.info(
            f"Dunning started: invoice={input.invoice_id} workflow={workflow_id}"
        )

        run_id = await workflow.execute_activity(
            create_dunning_run,
            args=[input.invoice_id, input.account_id, workflow_id],
            start_to_close_timeout=timedelta(seconds=30),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )

        # Stage 1: reminder at day 5
        if await self._sleep_or_paid(input.invoice_id, input.reminder_days):
            return await self._resolve(run_id, RESOLUTION_PAID)
        await workflow.execute_activity(
            send_payment_reminder,
            args=[input.invoice_id, input.account_id],
            start_to_close_timeout=timedelta(seconds=30),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )
        await self._advance_stage(run_id, STAGE_REMINDER)

        # Stage 2: formal notice at day 15 (so 10 more days from reminder)
        if await self._sleep_or_paid(
            input.invoice_id, input.notice_days - input.reminder_days
        ):
            return await self._resolve(run_id, RESOLUTION_PAID)
        await workflow.execute_activity(
            send_formal_notice,
            args=[input.invoice_id, input.account_id],
            start_to_close_timeout=timedelta(seconds=30),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )
        await self._advance_stage(run_id, STAGE_NOTICE)

        # Stage 3: suspend service at day 30
        if await self._sleep_or_paid(
            input.invoice_id, input.suspend_days - input.notice_days
        ):
            return await self._resolve(run_id, RESOLUTION_PAID)
        await workflow.execute_activity(
            suspend_service,
            arg=input.account_id,
            start_to_close_timeout=timedelta(seconds=60),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )
        await self._advance_stage(run_id, STAGE_SUSPENDED)

        # Notify support that the account is now suspended -- inbound
        # calls about "no internet" should land on an operator ready to
        # explain the dunning situation and take payment.
        await workflow.execute_activity(
            open_ticket_for_workflow,
            arg={
                "account_id": input.account_id,
                "type": "internal",
                "priority": "high",
                "subject": "Account auto-suspended for non-payment (day 30)",
                "description": (
                    "DunningWorkflow advanced to the suspend stage. Account "
                    "and active subscriptions are now status=suspended. "
                    "Customer calls about loss of service should land here. "
                    "Reactivation will be auto-handled by payment_received "
                    "signal; manual reactivation via the admin UI is "
                    "available if support takes payment over the phone."
                ),
                "assigned_queue": "tier1",
            },
            start_to_close_timeout=timedelta(seconds=30),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )

        # Stage 4: cancel at day 60
        if await self._sleep_or_paid(
            input.invoice_id, input.cancel_days - input.suspend_days
        ):
            return await self._resolve(run_id, RESOLUTION_PAID)
        await workflow.execute_activity(
            cancel_account,
            arg=input.account_id,
            start_to_close_timeout=timedelta(seconds=60),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )
        await self._advance_stage(run_id, STAGE_CANCELLED)

        return await self._resolve(run_id, RESOLUTION_ABANDONED)

    # ── helpers ──────────────────────────────────────

    async def _sleep_or_paid(self, invoice_id: str, days: float) -> bool:
        """
        Sleep up to `days` days, returning early if the payment_received
        signal fires. After waking (timer expired OR signal fired), do a
        DB check as belt-and-suspenders against missed signals.

        Returns True if the invoice is paid (workflow should short-circuit).
        """
        # wait_condition resolves when the lambda returns True OR on timeout.
        try:
            await workflow.wait_condition(
                lambda: self._payment_received,
                timeout=timedelta(days=days),
            )
        except TimeoutError:
            # Normal path: timer ran out without a signal. Fall through to DB check.
            pass

        # Belt-and-suspenders: even if no signal arrived, ask the DB directly.
        # The webhook could have updated the invoice without successfully
        # delivering a signal (e.g. worker offline at signal time).
        return await workflow.execute_activity(
            check_invoice_paid,
            arg=invoice_id,
            start_to_close_timeout=timedelta(seconds=15),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )

    async def _advance_stage(self, run_id: str, stage: str) -> None:
        self._stage = stage
        await workflow.execute_activity(
            record_dunning_event,
            args=[run_id, stage],
            start_to_close_timeout=timedelta(seconds=15),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )

    async def _resolve(self, run_id: str, resolution: str) -> dict:
        await workflow.execute_activity(
            resolve_dunning_run,
            args=[run_id, resolution],
            start_to_close_timeout=timedelta(seconds=15),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )
        workflow.logger.info(
            f"Dunning resolved: run={run_id} resolution={resolution} final_stage={self._stage}"
        )
        return {
            "run_id": run_id,
            "resolution": resolution,
            "final_stage": self._stage,
        }
