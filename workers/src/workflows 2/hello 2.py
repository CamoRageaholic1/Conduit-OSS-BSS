"""Hello-world workflow — validates the full Temporal pipeline."""

from datetime import timedelta
from temporalio import workflow

with workflow.unsafe.imports_passed_through():
    from src.activities.greet import say_hello, check_database


@workflow.defn
class HelloConduitWorkflow:
    @workflow.run
    async def run(self, name: str) -> dict:
        workflow.logger.info(f"HelloConduitWorkflow started for: {name}")

        greeting = await workflow.execute_activity(
            say_hello,
            name,
            start_to_close_timeout=timedelta(seconds=10),
        )

        db_status = await workflow.execute_activity(
            check_database,
            start_to_close_timeout=timedelta(seconds=10),
        )

        return {
            "greeting": greeting,
            "database": db_status,
        }
