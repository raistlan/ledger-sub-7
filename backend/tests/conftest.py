"""
Test configuration for L7 backend.

Uses a dedicated PostgreSQL test database (not SQLite).
SQLite does not enforce PostgreSQL's NUMERIC type semantics or CHECK constraints
the same way as PostgreSQL — test against the real database type.

Required env var: TEST_DATABASE_URL (PostgreSQL)
"""
import itertools
import os
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from httpx import AsyncClient, ASGITransport
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy import pool

from app.main import app
from app.models import Base
from app.database import get_db

TEST_DATABASE_URL = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+asyncpg://postgres:postgres@localhost:5432/l7_test"
)


@pytest_asyncio.fixture(scope="session")
async def test_engine():
    engine = create_async_engine(TEST_DATABASE_URL, poolclass=pool.NullPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield engine
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await engine.dispose()


def pytest_collection_modifyitems(items):
    # Run every async test on the session event loop, so tests can share the
    # session-scoped connection below (an asyncpg connection is bound to the loop
    # it was opened on). Fixtures default to the session loop via pytest.ini.
    session_loop = pytest.mark.asyncio(loop_scope="session")
    for item in items:
        if pytest_asyncio.is_async_test(item):
            item.add_marker(session_loop, append=False)


class SharedConnection:
    """The run's one database connection, replaced if a test leaves it closed.

    Connecting costs ~16 ms (scram-sha-256 auth); a query ~0.25 ms. So all tests
    share one connection. If a test closes it, the next test gets a fresh one
    instead of failing with "This Connection is closed", and so does every test
    after it. A connection killed server-side needs no help: SQLAlchemy detects
    the disconnect and reconnects by itself.
    """

    def __init__(self, engine):
        self.engine = engine
        self.conn = None

    async def get(self):
        if self.conn is None or self.conn.closed:
            self.conn = await self.engine.connect()
        return self.conn

    async def close(self):
        if self.conn is not None and not self.conn.closed:
            await self.conn.close()


@pytest_asyncio.fixture(scope="session")
async def shared_connection(test_engine):
    shared = SharedConnection(test_engine)
    yield shared
    await shared.close()


@pytest_asyncio.fixture
async def db_session(shared_connection):
    # Each test runs inside an outer transaction that is rolled back at the end.
    # join_transaction_mode="create_savepoint" turns the session's commit() calls
    # (in tests and in routers) into savepoint releases, so nothing a test
    # commits is visible to later tests.
    conn = await shared_connection.get()
    outer = await conn.begin()
    session = AsyncSession(
        bind=conn,
        expire_on_commit=False,
        autoflush=False,
        join_transaction_mode="create_savepoint",
    )
    try:
        yield session
    finally:
        await session.close()
        try:
            if not conn.closed and outer.is_active:
                await outer.rollback()
        except Exception:
            # The connection is unusable. Drop it so the next test reconnects;
            # this test has already failed on its own error.
            await conn.close()


@pytest.fixture
def next_created_at():
    """Strictly increasing created_at values, one second apart.

    Each test is a single database transaction, and now() is the transaction's
    start time, so every row a test inserts gets the same server-default
    created_at. Entries are ordered by (date, created_at); a test where
    insertion order matters sets created_at explicitly from this fixture.
    """
    base = datetime(2026, 1, 1, tzinfo=timezone.utc)
    ticks = itertools.count()
    return lambda: base + timedelta(seconds=next(ticks))


@pytest_asyncio.fixture
async def client(db_session):
    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()
