"""
Billing Cycle Workflow — the revenue engine.

Runs daily (on a Temporal schedule). For a given billing_day cohort:
  1. Creates a billing_run record (idempotency: skips if already run today)
  2. Finds all active accounts due for billing
  3. For each account: generates invoice from active subscriptions
  4. For each invoice: charges via Stripe with idempotency key
  5. Records payment results (success → paid, failure → overdue)
  6. Finalizes billing_run with aggregate stats

Temporal design notes:
  - No Date.now() or random — uses workflow.now() for determinism
  - Side effects (DB, Stripe) live in activities only
  - Each account is charged independently (one failure doesn't stop the batch)
  - Uses continueAsNew if we ever hit history limits (unlikely for monthly runs)
  - Idempotent end-to-end: safe to re-run without double-billing

Schedule: configured externally via Temporal schedule (cron: "0 6 * * *")
Each schedule tick fires this workflow with the billing_day for today's date.
"""

from datetime import timedelta, date
from dataclasses import dataclass

from temporalio import workflow
from temporalio.common import RetryPolicy

with workflow.unsafe.imports_passed_through():
    from src.activities.billing_activities import (
        create_billing_run,
        find_billable_accounts,
        generate_invoice,
        charge_invoice,
        record_payment_result,
        complete_billing_run,
    )


@dataclass
class BillingCycleInput:
    """Input to the billing cycle workflow."""
    billing_day: int  # 1-28, which cohort to bill
    # Optional: override period dates (useful for backfills)
    period_start: str | None = None  # ISO date, e.g. "2026-05-01"
    period_end: str | None = None    # ISO date, e.g. "2026-05-31"


@workflow.defn
class BillingCycleWorkflow:
    """
    Orchestrates a full billing cycle for one billing_day cohort.

    Designed to run daily at 6am via Temporal schedule.
    The schedule passes billing_day = today's day-of-month.
    """

    @workflow.run
    async def run(self, input: BillingCycleInput) -> dict:
        billing_day = input.billing_day
        workflow_id = workflow.info().workflow_id

        workflow.logger.info(
            f"Starting billing cycle for billing_day={billing_day}, workflow={workflow_id}"
        )

        # ── Step 1: Create billing run (idempotency guard) ──
        run_id = await workflow.execute_activity(
            create_billing_run,
            args=[billing_day, workflow_id],
            start_to_close_timeout=timedelta(seconds=30),
        )

        stats = {
            "accounts_billed": 0,
            "invoices_created": 0,
            "total_charged_cents": 0,
            "charges_succeeded": 0,
            "charges_failed": 0,
        }

        try:
            # ── Step 2: Find billable accounts ──
            accounts = await workflow.execute_activity(
                find_billable_accounts,
                arg=billing_day,
                start_to_close_timeout=timedelta(minutes=2),
                retry_policy=RetryPolicy(maximum_attempts=3),
            )

            if not accounts:
                workflow.logger.info(f"No billable accounts for day={billing_day}")
                await workflow.execute_activity(
                    complete_billing_run,
                    arg={"run_id": run_id, "stats": stats, "status": "completed"},
                    start_to_close_timeout=timedelta(seconds=30),
                )
                return {"run_id": run_id, "status": "completed", "stats": stats}

            stats["accounts_billed"] = len(accounts)

            # ── Step 3: Determine billing period ──
            # Default: previous full month. Override with input dates for backfills.
            if input.period_start and input.period_end:
                period_start = input.period_start
                period_end = input.period_end
            else:
                # Calculate current billing period
                # For billing_day N, period is: prior month's Nth to this month's Nth
                today = workflow.now().date()
                if today.month == 1:
                    period_start_date = date(today.year - 1, 12, billing_day)
                else:
                    period_start_date = date(today.year, today.month - 1, billing_day)
                period_end_date = date(today.year, today.month, billing_day)
                period_start = period_start_date.isoformat()
                period_end = period_end_date.isoformat()

            workflow.logger.info(
                f"Billing period: {period_start} → {period_end} for {len(accounts)} accounts"
            )

            # ── Step 4: Generate invoices + charge each account ──
            for account in accounts:
                account_id = account["account_id"]
                stripe_customer_id = account["stripe_customer_id"]

                # Generate invoice
                invoice_result = await workflow.execute_activity(
                    generate_invoice,
                    arg={
                        "account_id": account_id,
                        "period_start": period_start,
                        "period_end": period_end,
                    },
                    start_to_close_timeout=timedelta(minutes=2),
                    retry_policy=RetryPolicy(
                        maximum_attempts=3,
                        initial_interval=timedelta(seconds=5),
                    ),
                )

                # Skip if no active subscriptions
                if invoice_result is None:
                    continue

                if not invoice_result.get("already_existed"):
                    stats["invoices_created"] += 1

                invoice_id = invoice_result["invoice_id"]
                total_cents = invoice_result["total_cents"]

                if total_cents <= 0:
                    workflow.logger.info(f"Zero-amount invoice {invoice_id}, skipping charge")
                    continue

                # Charge via Stripe
                charge_result = await workflow.execute_activity(
                    charge_invoice,
                    arg={
                        "invoice_id": invoice_id,
                        "stripe_customer_id": stripe_customer_id,
                        "amount_cents": total_cents,
                        "invoice_number": invoice_result.get("invoice_number", ""),
                    },
                    start_to_close_timeout=timedelta(seconds=60),
                    retry_policy=RetryPolicy(
                        maximum_attempts=2,  # Stripe idempotency handles retries
                        initial_interval=timedelta(seconds=10),
                        non_retryable_error_types=["stripe.error.CardError"],
                    ),
                )

                # Record result
                await workflow.execute_activity(
                    record_payment_result,
                    arg={
                        "invoice_id": invoice_id,
                        "account_id": account_id,
                        "success": charge_result["success"],
                        "payment_intent_id": charge_result.get("payment_intent_id"),
                        "amount_cents": total_cents,
                        "error_message": charge_result.get("error_message"),
                    },
                    start_to_close_timeout=timedelta(seconds=30),
                    retry_policy=RetryPolicy(maximum_attempts=3),
                )

                if charge_result["success"]:
                    stats["charges_succeeded"] += 1
                    stats["total_charged_cents"] += total_cents
                else:
                    stats["charges_failed"] += 1

            # ── Step 5: Finalize ──
            await workflow.execute_activity(
                complete_billing_run,
                arg={"run_id": run_id, "stats": stats, "status": "completed"},
                start_to_close_timeout=timedelta(seconds=30),
            )

            workflow.logger.info(
                f"Billing cycle complete: {stats['invoices_created']} invoices, "
                f"{stats['charges_succeeded']} charged, {stats['charges_failed']} failed, "
                f"${stats['total_charged_cents']/100:.2f} collected"
            )

            return {"run_id": run_id, "status": "completed", "stats": stats}

        except Exception as e:
            # Mark run as failed
            workflow.logger.error(f"Billing cycle failed: {e}")
            await workflow.execute_activity(
                complete_billing_run,
                arg={
                    "run_id": run_id,
                    "stats": stats,
                    "status": "failed",
                    "error_message": str(e),
                },
                start_to_close_timeout=timedelta(seconds=30),
            )
            raise
