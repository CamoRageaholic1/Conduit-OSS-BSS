"""
Gaiia → Conduit polling diff sync workflow.

Architecture:
  1. Initial bulk load from Snowflake (one-time, run manually)
  2. Ongoing: poll Gaiia API for changes, diff against Conduit Postgres, apply deltas
  3. Goal: accelerated cutover to Conduit as primary system of record

This workflow runs on a Temporal schedule (e.g., every 15 minutes).
Each run:
  - Fetches recently modified records from Gaiia API
  - Compares against current Conduit state
  - Upserts only the diffs
  - Records sync metadata for reconciliation
"""

from datetime import timedelta
from temporalio import workflow
from temporalio.common import RetryPolicy

with workflow.unsafe.imports_passed_through():
    from src.activities.gaiia_sync_activities import (
        fetch_gaiia_accounts,
        fetch_gaiia_products,
        fetch_gaiia_subscriptions,
        diff_and_upsert_accounts,
        diff_and_upsert_products,
        diff_and_upsert_subscriptions,
        record_sync_checkpoint,
        get_last_sync_checkpoint,
    )


@workflow.defn
class GaiiaSyncWorkflow:
    """
    Polls Gaiia API for changes since last sync, diffs against Conduit DB,
    applies deltas. Designed to run on a 15-minute schedule.
    """

    @workflow.run
    async def run(self, entity_types: list[str] | None = None) -> dict:
        # Default: sync all entity types
        if entity_types is None:
            entity_types = ["accounts", "products", "subscriptions"]

        results = {}

        # Get last successful sync timestamp
        checkpoint = await workflow.execute_activity(
            get_last_sync_checkpoint,
            schedule_to_close_timeout=timedelta(seconds=30),
        )
        since = checkpoint.get("last_sync") if checkpoint else None

        workflow.logger.info(f"Starting sync. Last checkpoint: {since}")

        # ── Accounts ───────────────────────────
        if "accounts" in entity_types:
            gaiia_accounts = await workflow.execute_activity(
                fetch_gaiia_accounts,
                arg=since,
                start_to_close_timeout=timedelta(minutes=5),
                retry_policy=RetryPolicy(
                    maximum_attempts=3,
                    initial_interval=timedelta(seconds=10),
                ),
            )
            account_result = await workflow.execute_activity(
                diff_and_upsert_accounts,
                arg=gaiia_accounts,
                start_to_close_timeout=timedelta(minutes=10),
            )
            results["accounts"] = account_result

        # ── Products ──────────────────────────
        if "products" in entity_types:
            gaiia_products = await workflow.execute_activity(
                fetch_gaiia_products,
                arg=since,
                start_to_close_timeout=timedelta(minutes=5),
                retry_policy=RetryPolicy(
                    maximum_attempts=3,
                    initial_interval=timedelta(seconds=10),
                ),
            )
            product_result = await workflow.execute_activity(
                diff_and_upsert_products,
                arg=gaiia_products,
                start_to_close_timeout=timedelta(minutes=10),
            )
            results["products"] = product_result

        # ── Subscriptions ─────────────────────
        if "subscriptions" in entity_types:
            gaiia_subs = await workflow.execute_activity(
                fetch_gaiia_subscriptions,
                arg=since,
                start_to_close_timeout=timedelta(minutes=5),
                retry_policy=RetryPolicy(
                    maximum_attempts=3,
                    initial_interval=timedelta(seconds=10),
                ),
            )
            sub_result = await workflow.execute_activity(
                diff_and_upsert_subscriptions,
                arg=gaiia_subs,
                start_to_close_timeout=timedelta(minutes=10),
            )
            results["subscriptions"] = sub_result

        # ── Record checkpoint ─────────────────
        await workflow.execute_activity(
            record_sync_checkpoint,
            arg=results,
            schedule_to_close_timeout=timedelta(seconds=30),
        )

        workflow.logger.info(f"Sync complete: {results}")
        return results
