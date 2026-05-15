"""
Shared pytest fixtures for Conduit BSS worker tests.

Test strategy:
  - Temporal: WorkflowEnvironment.start_time_skipping() gives us a sandboxed
    Temporal that fast-forwards through timers. A 60-day dunning chain runs
    in milliseconds, not 60 days.
  - Postgres: tests run against the actual DATABASE_URL (the dev box's
    `conduit` DB by default). Each test truncates the dunning/invoice/credit
    tables on entry so it gets a clean slate without dropping schema.
  - All activities used by workflows under test share a single TaskQueue
    "test-queue" so workers can be spun up per-test.

To run:
  cd workers
  DATABASE_URL=postgresql://conduit:conduit@localhost:5432/conduit \\
      .venv/bin/pytest tests/

The first test that touches WorkflowEnvironment will download the Temporal
test-server binary from temporal.io (cached in ~/.cache/temporalio after).
"""

from __future__ import annotations

import os
import uuid
from collections.abc import AsyncIterator

import psycopg
import pytest_asyncio
from temporalio.testing import WorkflowEnvironment

# Tests target the same DATABASE_URL the worker uses by default. Override
# via env var when you want a separate test database.
DATABASE_URL = os.environ.get(
    "DATABASE_URL", "postgresql://conduit:conduit@localhost:5432/conduit"
)


# ── Postgres fixtures ──────────────────────────────────────────────────

@pytest_asyncio.fixture
async def db() -> AsyncIterator[psycopg.AsyncConnection]:
    """Per-test psycopg AsyncConnection. Caller commits as needed."""
    conn = await psycopg.AsyncConnection.connect(DATABASE_URL)
    try:
        yield conn
    finally:
        await conn.close()


@pytest_asyncio.fixture(autouse=True)
async def reset_billing_tables() -> AsyncIterator[None]:
    """
    Clear the test-relevant tables between tests.

    Truncate-cascade rather than delete-each-table so we don't have to
    re-derive the FK order. Restart sequences so invoice_number_seq
    starts predictably for assertion-based tests.

    NB: this is autouse=True -- runs for EVERY test in this directory.
    Disable with @pytest.mark.no_db_reset on individual tests if you
    later need test-state continuity.
    """
    async with await psycopg.AsyncConnection.connect(DATABASE_URL) as conn:
        async with conn.cursor() as cur:
            await cur.execute("""
                TRUNCATE
                    ticket_comment,
                    ticket,
                    transaction,
                    invoice_line,
                    invoice,
                    dunning_run,
                    account_credit,
                    billing_run,
                    communication,
                    activity,
                    subscription,
                    payment_method,
                    contact,
                    account,
                    service_location,
                    property
                RESTART IDENTITY CASCADE
            """)
        await conn.commit()
    yield


# ── Temporal fixtures ──────────────────────────────────────────────────

@pytest_asyncio.fixture(scope="session")
async def temporal_env() -> AsyncIterator[WorkflowEnvironment]:
    """
    Session-scoped time-skipping Temporal server.

    Reused across all tests in a session because spinning a fresh one takes
    1-2 seconds and we don't need workflow isolation at that level -- each
    test starts its own workflow with a unique workflow_id.
    """
    env = await WorkflowEnvironment.start_time_skipping()
    try:
        yield env
    finally:
        await env.shutdown()


# ── Domain helpers used across multiple test files ────────────────────

async def insert_account(
    conn: psycopg.AsyncConnection,
    *,
    account_number: str | None = None,
    billing_day: int = 15,
    stripe_customer_id: str | None = "cus_TEST_default",
) -> str:
    """
    Insert a minimal active account, return its UUID.

    The migrations require an account_number (unique). Defaults to a
    random one to keep tests independent without manual coordination.
    """
    account_number = account_number or f"TEST-{uuid.uuid4().hex[:8]}"
    async with conn.cursor() as cur:
        await cur.execute(
            """INSERT INTO account
                   (account_number, status, account_type, billing_day, stripe_customer_id)
               VALUES (%s, 'active', 'residential', %s, %s)
               RETURNING id""",
            (account_number, billing_day, stripe_customer_id),
        )
        row = await cur.fetchone()
        assert row is not None
        await conn.commit()
        return str(row[0])


async def insert_contact(
    conn: psycopg.AsyncConnection,
    account_id: str,
    *,
    email: str = "test@example.com",
) -> str:
    """Attach a primary contact to an account so dunning emails have a recipient."""
    async with conn.cursor() as cur:
        await cur.execute(
            """INSERT INTO contact
                   (account_id, first_name, last_name, email, is_primary)
               VALUES (%s, 'Test', 'User', %s, true)
               RETURNING id""",
            (account_id, email),
        )
        row = await cur.fetchone()
        assert row is not None
        await conn.commit()
        return str(row[0])


async def insert_invoice(
    conn: psycopg.AsyncConnection,
    account_id: str,
    *,
    total_cents: int = 5000,
    status: str = "overdue",
    invoice_number: str | None = None,
) -> str:
    """
    Insert an invoice for an account, default 'overdue' state -- the
    starting point for dunning. Returns invoice UUID.
    """
    invoice_number = invoice_number or f"INV-TEST-{uuid.uuid4().hex[:8]}"
    async with conn.cursor() as cur:
        await cur.execute(
            """INSERT INTO invoice
                   (account_id, invoice_number, status, period_start,
                    period_end, due_date, subtotal_cents, total_cents,
                    balance_cents)
               VALUES (%s, %s, %s, '2026-05-01', '2026-06-01',
                       '2026-05-15', %s, %s, %s)
               RETURNING id""",
            (account_id, invoice_number, status, total_cents, total_cents, total_cents),
        )
        row = await cur.fetchone()
        assert row is not None
        await conn.commit()
        return str(row[0])


async def insert_product(
    conn: psycopg.AsyncConnection,
    *,
    name: str = "Test Internet 1G",
    price_cents: int = 9900,
) -> str:
    """Insert a product for subscription/billing tests."""
    async with conn.cursor() as cur:
        await cur.execute(
            """INSERT INTO product (name, price_cents, billing_period, is_active)
               VALUES (%s, %s, 'monthly', true)
               RETURNING id""",
            (name, price_cents),
        )
        row = await cur.fetchone()
        assert row is not None
        await conn.commit()
        return str(row[0])


async def insert_subscription(
    conn: psycopg.AsyncConnection,
    account_id: str,
    product_id: str,
    *,
    quantity: int = 1,
) -> str:
    """Insert an active subscription tying an account to a product."""
    async with conn.cursor() as cur:
        await cur.execute(
            """INSERT INTO subscription
                   (account_id, product_id, quantity, status, started_at)
               VALUES (%s, %s, %s, 'active', now())
               RETURNING id""",
            (account_id, product_id, quantity),
        )
        row = await cur.fetchone()
        assert row is not None
        await conn.commit()
        return str(row[0])


async def insert_ticket(
    conn: psycopg.AsyncConnection,
    account_id: str | None = None,
    *,
    priority: str = "normal",
    response_minutes: int = 240,
    resolution_minutes: int = 2880,
    subject: str = "Test ticket",
    ticket_type: str = "support",
) -> str:
    """
    Insert a ticket directly for SLA workflow tests. Returns ticket UUID.

    Mirrors what POST /tickets does, but skipping the workflow start so
    the test can drive SlaMonitorWorkflow itself.
    """
    ticket_number = f"TKT-TEST-{uuid.uuid4().hex[:6]}"
    async with conn.cursor() as cur:
        await cur.execute(
            """INSERT INTO ticket
                   (ticket_number, account_id, type, status, priority, source,
                    subject, sla_response_due, sla_resolution_due,
                    opened_by, opened_at)
               VALUES (%s, %s, %s, 'new', %s, 'internal',
                       %s,
                       now() + (%s || ' minutes')::interval,
                       now() + (%s || ' minutes')::interval,
                       'test', now())
               RETURNING id""",
            (
                ticket_number, account_id, ticket_type, priority, subject,
                response_minutes, resolution_minutes,
            ),
        )
        row = await cur.fetchone()
        assert row is not None
        await conn.commit()
        return str(row[0])


async def mark_ticket_responded(
    conn: psycopg.AsyncConnection, ticket_id: str
) -> None:
    """Simulate an operator hitting the first response in time."""
    async with conn.cursor() as cur:
        await cur.execute(
            "UPDATE ticket SET first_response_at = now() WHERE id = %s",
            (ticket_id,),
        )
        await conn.commit()


async def mark_ticket_resolved(
    conn: psycopg.AsyncConnection, ticket_id: str
) -> None:
    """Simulate the resolved transition firing in time."""
    async with conn.cursor() as cur:
        await cur.execute(
            """UPDATE ticket
                  SET status='resolved',
                      first_response_at = COALESCE(first_response_at, now()),
                      resolved_at = now()
                WHERE id = %s""",
            (ticket_id,),
        )
        await conn.commit()


async def fetch_ticket_comments(
    conn: psycopg.AsyncConnection, ticket_id: str
) -> list[dict]:
    """Return all comments on a ticket, oldest first."""
    async with conn.cursor() as cur:
        await cur.execute(
            """SELECT author, body, is_customer_visible
                 FROM ticket_comment
                WHERE ticket_id = %s
                ORDER BY created_at ASC""",
            (ticket_id,),
        )
        rows = await cur.fetchall()
    return [
        {"author": r[0], "body": r[1], "is_customer_visible": r[2]}
        for r in rows
    ]


async def mark_invoice_paid(conn: psycopg.AsyncConnection, invoice_id: str) -> None:
    """Simulate a payment landing mid-dunning, the way the webhook would."""
    async with conn.cursor() as cur:
        await cur.execute(
            """UPDATE invoice
                  SET status = 'paid', paid_at = now(), balance_cents = 0,
                      updated_at = now()
                WHERE id = %s""",
            (invoice_id,),
        )
        await conn.commit()
