"""Conduit Temporal Worker — entry point."""

import asyncio
import os
import logging

from temporalio.client import Client
from temporalio.worker import Worker

from src.workflows.hello import HelloConduitWorkflow
from src.activities.greet import say_hello, check_database

TEMPORAL_ADDRESS = os.environ.get("TEMPORAL_ADDRESS", "temporal:7233")
TASK_QUEUE = os.environ.get("TASK_QUEUE", "conduit-main")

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
        ],
        activities=[
            say_hello,
            check_database,
        ],
    )

    logger.info("Worker started — polling for tasks...")
    await worker.run()


if __name__ == "__main__":
    asyncio.run(main())
