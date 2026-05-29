"""
Conduit Temporal Worker — entry point.

Connects to the Temporal server and starts polling the task queue
for workflow and activity tasks.

Usage:
  python -m src.worker
"""

import asyncio
import os
import logging

from temporalio.client import Client
from temporalio.worker import Worker

from src.workflows.hello import HelloConduitWorkflow
from src.workflows.gaiia_sync import GaiiaSyncWorkflow
from src.workflows.billing_cycle import BillingCycleWorkflow
from src.workflows.dunning import DunningWorkflow
from src.workflows.provisioning import ProvisioningWorkflow
from src.workflows.sla_monitor import SlaMonitorWorkflow
from src.workflows.sla_janitor import SlaJanitorWorkflow
from src.activities.greet import say_hello, check_database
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
from src.activities.billing_activities import (
    create_billing_run,
    find_billable_accounts,
    generate_invoice,
    charge_invoice,
    record_payment_result,
    complete_billing_run,
)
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
from src.activities.provisioning_activities import (
    create_account_from_order,
    create_provisioning_run,
    activate_via_calix,
    send_welcome_email,
    mark_account_active,
    record_provisioning_stage,
    resolve_provisioning_run,
)
from src.activities.sla_activities import (
    check_ticket_state,
    record_sla_breach,
)
from src.activities.ticket_activities import open_ticket_for_workflow
from src.activities.sla_janitor_activities import find_unmonitored_tickets

# ── Config ──────────────────────────────────────
TEMPORAL_ADDRESS = os.environ.get("TEMPORAL_ADDRESS", "temporal:7233")
TASK_QUEUE = os.environ.get("TASK_QUEUE", "conduit-main")

# ── Logging ─────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("conduit.worker")


async def main():
    logger.info(f"Connecting to Temporal at {TEMPORAL_ADDRESS}...")
    client = await Client.connect(TEMPORAL_ADDRESS)
    logger.info(f"Connected. Starting worker on queue: {TASK_QUEUE}")

    worker = Worker(
        client,
        task_queue=TASK_QUEUE,
        workflows=[
            HelloConduitWorkflow,
            GaiiaSyncWorkflow,
            BillingCycleWorkflow,
            DunningWorkflow,
            ProvisioningWorkflow,
            SlaMonitorWorkflow,
            SlaJanitorWorkflow,
        ],
        activities=[
            # Hello world
            say_hello,
            check_database,
            # Gaiia sync
            fetch_gaiia_accounts,
            fetch_gaiia_products,
            fetch_gaiia_subscriptions,
            diff_and_upsert_accounts,
            diff_and_upsert_products,
            diff_and_upsert_subscriptions,
            record_sync_checkpoint,
            get_last_sync_checkpoint,
            # Billing cycle
            create_billing_run,
            find_billable_accounts,
            generate_invoice,
            charge_invoice,
            record_payment_result,
            complete_billing_run,
            # Dunning
            create_dunning_run,
            check_invoice_paid,
            send_payment_reminder,
            send_formal_notice,
            suspend_service,
            cancel_account,
            record_dunning_event,
            resolve_dunning_run,
            # Provisioning
            create_account_from_order,
            create_provisioning_run,
            activate_via_calix,
            send_welcome_email,
            mark_account_active,
            record_provisioning_stage,
            resolve_provisioning_run,
            # SLA monitor
            check_ticket_state,
            record_sla_breach,
            # Ticket creation from other workflows
            open_ticket_for_workflow,
            # SLA janitor
            find_unmonitored_tickets,
        ],
    )

    logger.info("Worker started — polling for tasks...")
    await worker.run()


if __name__ == "__main__":
    asyncio.run(main())
