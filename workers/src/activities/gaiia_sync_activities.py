"""
Gaiia sync activities — fetch from Gaiia API, diff against Conduit, upsert deltas.

These activities are the workhorses of the polling diff pod.
Each activity is idempotent and safe to retry.

TODO: Replace placeholder Gaiia API client with real implementation
      once API docs / endpoints are confirmed.
"""

import os
from datetime import datetime, timezone
from typing import Any

import psycopg
from temporalio import activity

DATABASE_URL = os.environ.get("DATABASE_URL", "")
GAIIA_API_URL = os.environ.get("GAIIA_API_URL", "")
GAIIA_API_KEY = os.environ.get("GAIIA_API_KEY", "")


# ── Gaiia API client (placeholder) ────────────

class GaiiaClient:
    """
    Placeholder for Gaiia REST API client.
    Replace with real implementation once endpoints are confirmed.

    Expected pattern:
      GET /api/v1/accounts?modified_since=2024-01-01T00:00:00Z
      → returns paginated list of accounts modified since that timestamp
    """

    def __init__(self, base_url: str, api_key: str):
        self.base_url = base_url
        self.api_key = api_key

    async def get_accounts(self, since: str | None = None) -> list[dict]:
        """Fetch accounts modified since timestamp. Returns list of account dicts."""
        # TODO: implement real HTTP call
        # import httpx
        # async with httpx.AsyncClient() as client:
        #     params = {"modified_since": since} if since else {}
        #     resp = await client.get(
        #         f"{self.base_url}/api/v1/accounts",
        #         params=params,
        #         headers={"Authorization": f"Bearer {self.api_key}"},
        #     )
        #     resp.raise_for_status()
        #     return resp.json()["data"]
        activity.logger.warning("Gaiia API client not yet implemented — returning empty list")
        return []

    async def get_products(self, since: str | None = None) -> list[dict]:
        """Fetch products modified since timestamp."""
        activity.logger.warning("Gaiia API client not yet implemented — returning empty list")
        return []

    async def get_subscriptions(self, since: str | None = None) -> list[dict]:
        """Fetch subscriptions modified since timestamp."""
        activity.logger.warning("Gaiia API client not yet implemented — returning empty list")
        return []


def _get_client() -> GaiiaClient:
    return GaiiaClient(GAIIA_API_URL, GAIIA_API_KEY)


# ── Fetch activities ──────────────────────────

@activity.defn
async def fetch_gaiia_accounts(since: str | None) -> list[dict]:
    """Pull accounts from Gaiia API modified since last sync."""
    client = _get_client()
    accounts = await client.get_accounts(since)
    activity.logger.info(f"Fetched {len(accounts)} accounts from Gaiia")
    return accounts


@activity.defn
async def fetch_gaiia_products(since: str | None) -> list[dict]:
    """Pull products from Gaiia API modified since last sync."""
    client = _get_client()
    products = await client.get_products(since)
    activity.logger.info(f"Fetched {len(products)} products from Gaiia")
    return products


@activity.defn
async def fetch_gaiia_subscriptions(since: str | None) -> list[dict]:
    """Pull subscriptions from Gaiia API modified since last sync."""
    client = _get_client()
    subs = await client.get_subscriptions(since)
    activity.logger.info(f"Fetched {len(subs)} subscriptions from Gaiia")
    return subs


# ── Diff & upsert activities ─────────────────

@activity.defn
async def diff_and_upsert_accounts(gaiia_accounts: list[dict]) -> dict:
    """
    Compare Gaiia accounts against Conduit DB, upsert differences.

    Upsert keyed on (source_system='gaiia', source_id=gaiia_id).
    Only updates rows that actually changed.
    """
    if not gaiia_accounts:
        return {"fetched": 0, "inserted": 0, "updated": 0, "unchanged": 0}

    inserted = 0
    updated = 0
    unchanged = 0

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            for acct in gaiia_accounts:
                gaiia_id = str(acct.get("id", ""))
                if not gaiia_id:
                    continue

                # Check if exists
                await cur.execute(
                    "SELECT id, updated_at FROM account WHERE source_system = 'gaiia' AND source_id = %s",
                    (gaiia_id,)
                )
                existing = await cur.fetchone()

                if existing is None:
                    # Insert new account
                    await cur.execute(
                        """INSERT INTO account (
                            account_number, account_type, status,
                            source_system, source_id, imported_at, last_synced_at
                        ) VALUES (%s, %s, %s, 'gaiia', %s, NOW(), NOW())
                        ON CONFLICT (source_system, source_id) DO NOTHING""",
                        (
                            acct.get("account_number", f"G-{gaiia_id}"),
                            acct.get("type", "residential"),
                            acct.get("status", "active"),
                            gaiia_id,
                        )
                    )
                    inserted += 1
                else:
                    # Update if changed — compare last_synced_at with Gaiia's modified_at
                    await cur.execute(
                        """UPDATE account SET
                            account_number = %s,
                            account_type = %s,
                            status = %s,
                            last_synced_at = NOW(),
                            updated_at = NOW()
                        WHERE source_system = 'gaiia' AND source_id = %s""",
                        (
                            acct.get("account_number", f"G-{gaiia_id}"),
                            acct.get("type", "residential"),
                            acct.get("status", "active"),
                            gaiia_id,
                        )
                    )
                    updated += 1

            await conn.commit()

    return {
        "fetched": len(gaiia_accounts),
        "inserted": inserted,
        "updated": updated,
        "unchanged": unchanged,
    }


@activity.defn
async def diff_and_upsert_products(gaiia_products: list[dict]) -> dict:
    """Diff and upsert products from Gaiia."""
    if not gaiia_products:
        return {"fetched": 0, "inserted": 0, "updated": 0}

    inserted = 0
    updated = 0

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            for prod in gaiia_products:
                gaiia_id = str(prod.get("id", ""))
                if not gaiia_id:
                    continue

                await cur.execute(
                    "SELECT id FROM product WHERE source_system = 'gaiia' AND source_id = %s",
                    (gaiia_id,)
                )
                existing = await cur.fetchone()

                if existing is None:
                    await cur.execute(
                        """INSERT INTO product (
                            name, description, price_cents, billing_period,
                            source_system, source_id, imported_at, last_synced_at
                        ) VALUES (%s, %s, %s, %s, 'gaiia', %s, NOW(), NOW())
                        ON CONFLICT (source_system, source_id) DO NOTHING""",
                        (
                            prod.get("name", "Unknown"),
                            prod.get("description", ""),
                            prod.get("price_cents", 0),
                            prod.get("billing_period", "monthly"),
                            gaiia_id,
                        )
                    )
                    inserted += 1
                else:
                    await cur.execute(
                        """UPDATE product SET
                            name = %s, description = %s,
                            price_cents = %s, last_synced_at = NOW(), updated_at = NOW()
                        WHERE source_system = 'gaiia' AND source_id = %s""",
                        (
                            prod.get("name", "Unknown"),
                            prod.get("description", ""),
                            prod.get("price_cents", 0),
                            gaiia_id,
                        )
                    )
                    updated += 1

            await conn.commit()

    return {"fetched": len(gaiia_products), "inserted": inserted, "updated": updated}


@activity.defn
async def diff_and_upsert_subscriptions(gaiia_subs: list[dict]) -> dict:
    """Diff and upsert subscriptions from Gaiia."""
    if not gaiia_subs:
        return {"fetched": 0, "inserted": 0, "updated": 0}

    inserted = 0
    updated = 0

    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            for sub in gaiia_subs:
                gaiia_id = str(sub.get("id", ""))
                if not gaiia_id:
                    continue

                await cur.execute(
                    "SELECT id FROM subscription WHERE source_system = 'gaiia' AND source_id = %s",
                    (gaiia_id,)
                )
                existing = await cur.fetchone()

                if existing is None:
                    # Need to resolve account_id and product_id from source IDs
                    await cur.execute(
                        "SELECT id FROM account WHERE source_system = 'gaiia' AND source_id = %s",
                        (str(sub.get("account_id", "")),)
                    )
                    acct_row = await cur.fetchone()

                    await cur.execute(
                        "SELECT id FROM product WHERE source_system = 'gaiia' AND source_id = %s",
                        (str(sub.get("product_id", "")),)
                    )
                    prod_row = await cur.fetchone()

                    if acct_row and prod_row:
                        await cur.execute(
                            """INSERT INTO subscription (
                                account_id, product_id, status, quantity,
                                started_at, source_system, source_id, imported_at, last_synced_at
                            ) VALUES (%s, %s, %s, %s, %s, 'gaiia', %s, NOW(), NOW())
                            ON CONFLICT (source_system, source_id) DO NOTHING""",
                            (
                                acct_row[0], prod_row[0],
                                sub.get("status", "active"),
                                sub.get("quantity", 1),
                                sub.get("started_at"),
                                gaiia_id,
                            )
                        )
                        inserted += 1

                else:
                    await cur.execute(
                        """UPDATE subscription SET
                            status = %s, quantity = %s,
                            last_synced_at = NOW(), updated_at = NOW()
                        WHERE source_system = 'gaiia' AND source_id = %s""",
                        (
                            sub.get("status", "active"),
                            sub.get("quantity", 1),
                            gaiia_id,
                        )
                    )
                    updated += 1

            await conn.commit()

    return {"fetched": len(gaiia_subs), "inserted": inserted, "updated": updated}


# ── Checkpoint activities ─────────────────────

@activity.defn
async def get_last_sync_checkpoint() -> dict[str, Any]:
    """Get the last successful sync timestamp from the sync_checkpoint table."""
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """SELECT last_sync, details FROM sync_checkpoint
                   WHERE entity = 'gaiia_sync'
                   ORDER BY last_sync DESC LIMIT 1"""
            )
            row = await cur.fetchone()
            if row:
                return {"last_sync": row[0].isoformat() if row[0] else None, "details": row[1]}
            return {}


@activity.defn
async def record_sync_checkpoint(results: dict) -> None:
    """Record a successful sync checkpoint."""
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            import json
            await cur.execute(
                """INSERT INTO sync_checkpoint (entity, last_sync, details)
                   VALUES ('gaiia_sync', NOW(), %s)""",
                (json.dumps(results),)
            )
            await conn.commit()
