"""Hello-world activity — validates Temporal + Python setup."""

from temporalio import activity
from datetime import datetime


@activity.defn
async def say_hello(name: str) -> str:
    activity.logger.info(f"say_hello activity called with: {name}")
    return f"Hello, {name}! Conduit worker is alive at {datetime.utcnow().isoformat()}Z"


@activity.defn
async def check_database() -> dict:
    import os
    import psycopg

    database_url = os.environ.get("DATABASE_URL", "")
    try:
        async with await psycopg.AsyncConnection.connect(database_url) as conn:
            async with conn.cursor() as cur:
                await cur.execute("SELECT COUNT(*) FROM account")
                row = await cur.fetchone()
                count = row[0] if row else 0
                return {"status": "ok", "account_count": count}
    except Exception as e:
        activity.logger.error(f"Database check failed: {e}")
        return {"status": "error", "message": str(e)}
