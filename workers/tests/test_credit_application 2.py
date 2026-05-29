"""
Tests for pending account_credit application during invoice generation.

The contract (per workers/src/activities/billing_activities.py):
  - On generate_invoice, look up account_credit rows WHERE status='pending'
    ORDER BY created_at (FIFO).
  - Apply credits whole, in order, while each one fits in remaining subtotal.
  - Skip credits that would push subtotal below zero (no partial application,
    no negative invoices). Skipped credits stay 'pending' for next month.
  - Mark applied credits with applied_to_invoice_id + status='applied'.

These tests call generate_invoice directly as a coroutine -- it's an
@activity.defn but it's still just an async function. No Temporal needed.
"""

from __future__ import annotations

import psycopg
import pytest

from src.activities.billing_activities import generate_invoice
from tests.conftest import (
    insert_account,
    insert_product,
    insert_subscription,
)


async def _insert_credit(
    conn: psycopg.AsyncConnection,
    account_id: str,
    amount_cents: int,
    *,
    reason: str = "proration_downgrade",
    description: str = "Test credit",
) -> str:
    """Insert a pending credit, return its UUID."""
    async with conn.cursor() as cur:
        await cur.execute(
            """INSERT INTO account_credit
                   (account_id, amount_cents, reason, description, status)
               VALUES (%s, %s, %s, %s, 'pending')
               RETURNING id""",
            (account_id, amount_cents, reason, description),
        )
        row = await cur.fetchone()
        assert row is not None
        await conn.commit()
        return str(row[0])


async def _fetch_credit(conn: psycopg.AsyncConnection, credit_id: str) -> dict:
    async with conn.cursor() as cur:
        await cur.execute(
            """SELECT status, applied_to_invoice_id, applied_at
                 FROM account_credit
                WHERE id = %s""",
            (credit_id,),
        )
        row = await cur.fetchone()
        assert row is not None
        return {
            "status": row[0],
            "applied_to_invoice_id": str(row[1]) if row[1] else None,
            "applied_at": row[2],
        }


async def _fetch_invoice_summary(
    conn: psycopg.AsyncConnection, invoice_id: str
) -> dict:
    async with conn.cursor() as cur:
        await cur.execute(
            """SELECT subtotal_cents, total_cents,
                      (SELECT count(*) FROM invoice_line WHERE invoice_id = %s),
                      (SELECT count(*) FROM invoice_line
                        WHERE invoice_id = %s AND total_cents < 0)
                 FROM invoice WHERE id = %s""",
            (invoice_id, invoice_id, invoice_id),
        )
        row = await cur.fetchone()
        assert row is not None
        return {
            "subtotal_cents": row[0],
            "total_cents": row[1],
            "line_count": row[2],
            "negative_lines": row[3],
        }


@pytest.mark.asyncio
async def test_credit_smaller_than_subtotal_gets_applied(
    db: psycopg.AsyncConnection,
):
    """5000c sub + 1500c credit -> invoice subtotal 3500c, credit marked applied."""
    account_id = await insert_account(db)
    product_id = await insert_product(db, price_cents=5000)
    await insert_subscription(db, account_id, product_id)
    credit_id = await _insert_credit(db, account_id, 1500, description="Goodwill")

    result = await generate_invoice({
        "account_id": account_id,
        "period_start": "2026-05-01",
        "period_end": "2026-06-01",
    })

    assert result is not None
    summary = await _fetch_invoice_summary(db, result["invoice_id"])
    assert summary["subtotal_cents"] == 3500  # 5000 sub - 1500 credit
    assert summary["total_cents"] == 3500     # no tax (stub)
    assert summary["negative_lines"] == 1
    assert summary["line_count"] == 2         # 1 product + 1 credit

    credit = await _fetch_credit(db, credit_id)
    assert credit["status"] == "applied"
    assert credit["applied_to_invoice_id"] == result["invoice_id"]


@pytest.mark.asyncio
async def test_credit_larger_than_subtotal_stays_pending(
    db: psycopg.AsyncConnection,
):
    """
    5000c sub + 7000c credit -> 7000 doesn't fit, stays pending. Invoice
    is just the 5000 product line, no credit applied. Customer's value
    isn't lost; they get the credit next month.
    """
    account_id = await insert_account(db)
    product_id = await insert_product(db, price_cents=5000)
    await insert_subscription(db, account_id, product_id)
    credit_id = await _insert_credit(db, account_id, 7000)

    result = await generate_invoice({
        "account_id": account_id,
        "period_start": "2026-05-01",
        "period_end": "2026-06-01",
    })

    assert result is not None
    summary = await _fetch_invoice_summary(db, result["invoice_id"])
    assert summary["subtotal_cents"] == 5000
    assert summary["negative_lines"] == 0
    assert summary["line_count"] == 1

    credit = await _fetch_credit(db, credit_id)
    assert credit["status"] == "pending"
    assert credit["applied_to_invoice_id"] is None


@pytest.mark.asyncio
async def test_multiple_credits_applied_fifo(db: psycopg.AsyncConnection):
    """
    9900c sub + three credits (1000, 2000, 8000). FIFO order: 1000 fits,
    2000 fits (remaining 6900), 8000 doesn't fit (would go negative). So
    1000 + 2000 applied, 8000 left pending. Invoice = 9900 - 3000 = 6900.
    """
    account_id = await insert_account(db)
    product_id = await insert_product(db, price_cents=9900)
    await insert_subscription(db, account_id, product_id)

    # Insert in deliberate order to lock FIFO semantics.
    first  = await _insert_credit(db, account_id, 1000, description="First")
    second = await _insert_credit(db, account_id, 2000, description="Second")
    third  = await _insert_credit(db, account_id, 8000, description="Third (too big)")

    result = await generate_invoice({
        "account_id": account_id,
        "period_start": "2026-05-01",
        "period_end": "2026-06-01",
    })

    assert result is not None
    summary = await _fetch_invoice_summary(db, result["invoice_id"])
    assert summary["subtotal_cents"] == 9900 - 1000 - 2000  # 6900
    assert summary["negative_lines"] == 2
    assert summary["line_count"] == 3  # 1 product + 2 credit lines

    assert (await _fetch_credit(db, first))["status"] == "applied"
    assert (await _fetch_credit(db, second))["status"] == "applied"
    third_row = await _fetch_credit(db, third)
    assert third_row["status"] == "pending"
    assert third_row["applied_to_invoice_id"] is None


@pytest.mark.asyncio
async def test_no_credits_no_change(db: psycopg.AsyncConnection):
    """Sanity baseline: with no pending credits, invoice == subscription subtotal."""
    account_id = await insert_account(db)
    product_id = await insert_product(db, price_cents=4200)
    await insert_subscription(db, account_id, product_id)

    result = await generate_invoice({
        "account_id": account_id,
        "period_start": "2026-05-01",
        "period_end": "2026-06-01",
    })

    assert result is not None
    summary = await _fetch_invoice_summary(db, result["invoice_id"])
    assert summary["subtotal_cents"] == 4200
    assert summary["total_cents"] == 4200
    assert summary["line_count"] == 1
    assert summary["negative_lines"] == 0
