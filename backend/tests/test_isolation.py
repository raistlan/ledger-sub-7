"""Test isolation: data committed in one test must not be visible in the next.

The two tests run in file order. The first commits a user, as many tests do via
db.commit(). The second checks that the user is gone. conftest.py wraps each
test in an outer transaction that is rolled back, so the commit only releases a
savepoint inside it.
"""
from datetime import date

import jwt
import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.config import settings
from app.models import Budget, Entry, User

EMAIL = "isolation-probe@example.com"


@pytest.mark.asyncio
async def test_isolation_commit_inside_test(db_session):
    db_session.add(User(email=EMAIL, name="Probe", google_id="isolation-probe"))
    await db_session.commit()
    found = await db_session.scalar(select(User).where(User.email == EMAIL))
    assert found is not None


@pytest.mark.asyncio
async def test_isolation_previous_commit_rolled_back(db_session):
    found = await db_session.scalar(select(User).where(User.email == EMAIL))
    assert found is None


# --- A broken connection fails only its own test ------------------------------
#
# All tests share one connection (conftest.py). If a test leaves it unusable,
# the fixture must replace it, or every later test fails with connection errors
# that hide the real first failure.

@pytest.mark.asyncio
async def test_isolation_connection_killed_mid_test(db_session):
    # Terminate this connection's own backend, as a container restart or a
    # cancelled query would.
    with pytest.raises(DBAPIError):
        await db_session.execute(text("SELECT pg_terminate_backend(pg_backend_pid())"))


@pytest.mark.asyncio
async def test_isolation_next_test_gets_a_working_connection(db_session):
    # SQLAlchemy notices the disconnect above and reconnects by itself.
    assert await db_session.scalar(text("SELECT 1")) == 1


@pytest.mark.asyncio
async def test_isolation_connection_closed_mid_test(db_session):
    # Closing the connection is not something SQLAlchemy recovers from: without
    # the fixture's check, every later test fails with "This Connection is closed".
    conn = await db_session.connection()
    await conn.close()


@pytest.mark.asyncio
async def test_isolation_test_after_close_gets_a_working_connection(db_session):
    assert await db_session.scalar(text("SELECT 1")) == 1


# --- created_at inside a test --------------------------------------------------
#
# Each test is one database transaction, and now() is the transaction's start
# time, so every row a test inserts gets the same server-default created_at.
# Tests where insertion order matters use the next_created_at fixture.

@pytest.mark.asyncio
async def test_isolation_server_default_created_at_is_equal_within_a_test(db_session):
    a = User(email="ts-a@example.com", name="A", google_id="ts-a")
    db_session.add(a)
    await db_session.commit()
    b = User(email="ts-b@example.com", name="B", google_id="ts-b")
    db_session.add(b)
    await db_session.commit()
    await db_session.refresh(a)
    await db_session.refresh(b)
    assert a.created_at == b.created_at


def test_next_created_at_is_strictly_increasing(next_created_at):
    stamps = [next_created_at() for _ in range(3)]
    assert stamps == sorted(stamps)
    assert len(set(stamps)) == 3
    assert all(s.tzinfo is not None for s in stamps)


@pytest.mark.asyncio
async def test_entries_same_day_are_ordered_by_created_at(client, db_session, next_created_at):
    """ORDER BY date, created_at: same-day entries come back in creation order,
    not insertion order (inserted here in reverse)."""
    user = User(email="order@example.com", name="Order", google_id="order")
    db_session.add(user)
    await db_session.flush()
    budget = Budget(user_id=user.id, weekly_amount=200)
    db_session.add(budget)
    await db_session.flush()

    first_at, second_at = next_created_at(), next_created_at()
    day = date(2026, 3, 1)
    second = Entry(user_id=user.id, budget_id=budget.id, amount=2, type="expense", date=day, created_at=second_at)
    first = Entry(user_id=user.id, budget_id=budget.id, amount=1, type="expense", date=day, created_at=first_at)
    db_session.add(second)
    await db_session.flush()
    db_session.add(first)
    await db_session.commit()

    token = jwt.encode({"sub": str(user.id)}, settings.JWT_SECRET, algorithm="HS256")
    client.cookies.set("access_token", token)  # per-request cookies= is deprecated in httpx
    resp = await client.get("/api/v1/entries")
    assert resp.status_code == 200
    assert [e["id"] for e in resp.json()["data"]] == [str(first.id), str(second.id)]
