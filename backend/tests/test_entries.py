"""
Entry CRUD tests.
Key invariant: budget_id is NEVER accepted from client — always resolved server-side.
"""
import uuid
import pytest
from datetime import date
from httpx import AsyncClient
import jwt
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User, Budget, Entry
from app.config import settings


async def _create_user_with_budget(db: AsyncSession) -> tuple[User, Budget]:
    user = User(
        email=f"test_{uuid.uuid4().hex[:8]}@example.com",
        name="Test User",
        google_id=f"google_{uuid.uuid4().hex}",
        week_start_day=0,
    )
    db.add(user)
    await db.flush()
    budget = Budget(user_id=user.id, weekly_amount=200)
    db.add(budget)
    await db.flush()
    await db.commit()
    return user, budget


_CSRF_TOKEN = "test-csrf-token"


def _auth_cookie(user_id: uuid.UUID) -> dict:
    token = jwt.encode({"sub": str(user_id)}, settings.JWT_SECRET, algorithm="HS256")
    return {"access_token": token}


def _auth_cookies_with_csrf(user_id: uuid.UUID) -> dict:
    return {**_auth_cookie(user_id), "csrf_token": _CSRF_TOKEN}


def _as(client, cookies: dict):
    """The client with exactly these cookies, for the next request.

    httpx deprecates per-request cookies=; this sets them on the client
    instead, clearing any left from an earlier request or user.
    """
    client.cookies.clear()
    for name, value in cookies.items():
        client.cookies.set(name, value)
    return client


def _csrf_header() -> dict:
    return {"X-CSRF-Token": _CSRF_TOKEN}


@pytest.mark.asyncio
async def test_create_entry_resolves_budget_server_side(client: AsyncClient, db_session: AsyncSession):
    """budget_id must never be accepted from client — always resolved server-side."""
    user, budget = await _create_user_with_budget(db_session)
    fake_budget_id = str(uuid.uuid4())

    resp = await _as(client, _auth_cookies_with_csrf(user.id)).post(
        "/api/v1/entries",
        json={
            "amount": 10.00,
            "type": "expense",
            "date": "2026-03-01",
            "budget_id": fake_budget_id,  # should be IGNORED
        },
        headers=_csrf_header(),
    )
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["budget_id"] == str(budget.id)  # server resolved, not client-supplied


@pytest.mark.asyncio
async def test_create_entry_negative_amount_rejected(client: AsyncClient, db_session: AsyncSession):
    user, _ = await _create_user_with_budget(db_session)
    resp = await _as(client, _auth_cookies_with_csrf(user.id)).post(
        "/api/v1/entries",
        json={"amount": -5.00, "type": "expense", "date": "2026-03-01"},
        headers=_csrf_header(),
    )
    assert resp.status_code == 400


@pytest.mark.asyncio
async def test_create_entry_zero_amount_rejected(client: AsyncClient, db_session: AsyncSession):
    user, _ = await _create_user_with_budget(db_session)
    resp = await _as(client, _auth_cookies_with_csrf(user.id)).post(
        "/api/v1/entries",
        json={"amount": 0, "type": "expense", "date": "2026-03-01"},
        headers=_csrf_header(),
    )
    assert resp.status_code == 400


@pytest.mark.asyncio
async def test_delete_entry_ownership(client: AsyncClient, db_session: AsyncSession):
    """User cannot delete entries belonging to another user."""
    user1, budget1 = await _create_user_with_budget(db_session)
    user2, _ = await _create_user_with_budget(db_session)

    # Create entry for user1
    entry = Entry(
        user_id=user1.id,
        budget_id=budget1.id,
        amount=25.00,
        type="expense",
        date=date(2026, 3, 1),
    )
    db_session.add(entry)
    await db_session.commit()

    # User2 tries to delete user1's entry
    resp = await _as(client, _auth_cookies_with_csrf(user2.id)).delete(
        f"/api/v1/entries/{entry.id}",
        headers=_csrf_header(),
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_list_entries_only_own(client: AsyncClient, db_session: AsyncSession):
    """Entry list must only show authenticated user's entries."""
    user1, budget1 = await _create_user_with_budget(db_session)
    user2, budget2 = await _create_user_with_budget(db_session)

    e1 = Entry(user_id=user1.id, budget_id=budget1.id, amount=10, type="expense", date=date(2026, 3, 1))
    e2 = Entry(user_id=user2.id, budget_id=budget2.id, amount=20, type="expense", date=date(2026, 3, 1))
    db_session.add_all([e1, e2])
    await db_session.commit()

    resp = await _as(client, _auth_cookie(user1.id)).get("/api/v1/entries")
    assert resp.status_code == 200
    ids = [e["id"] for e in resp.json()["data"]]
    assert str(e1.id) in ids
    assert str(e2.id) not in ids


@pytest.mark.asyncio
async def test_entry_invalid_type_rejected(client: AsyncClient, db_session: AsyncSession):
    user, _ = await _create_user_with_budget(db_session)
    resp = await _as(client, _auth_cookies_with_csrf(user.id)).post(
        "/api/v1/entries",
        json={"amount": 10, "type": "invalid_type", "date": "2026-03-01"},
        headers=_csrf_header(),
    )
    assert resp.status_code == 400


@pytest.mark.asyncio
async def test_update_entry(client: AsyncClient, db_session: AsyncSession):
    """PUT /entries/{id} updates fields and returns updated entry."""
    user, budget = await _create_user_with_budget(db_session)
    entry = Entry(
        user_id=user.id,
        budget_id=budget.id,
        amount=15.00,
        type="expense",
        date=date(2026, 3, 1),
    )
    db_session.add(entry)
    await db_session.commit()

    resp = await _as(client, _auth_cookies_with_csrf(user.id)).put(
        f"/api/v1/entries/{entry.id}",
        json={"amount": 25.00, "type": "credit"},
        headers=_csrf_header(),
    )
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["amount"] == 25.0
    assert data["type"] == "credit"


@pytest.mark.asyncio
async def test_update_entry_ownership(client: AsyncClient, db_session: AsyncSession):
    """User cannot update entries belonging to another user."""
    user1, budget1 = await _create_user_with_budget(db_session)
    user2, _ = await _create_user_with_budget(db_session)

    entry = Entry(
        user_id=user1.id,
        budget_id=budget1.id,
        amount=50.00,
        type="expense",
        date=date(2026, 3, 1),
    )
    db_session.add(entry)
    await db_session.commit()

    resp = await _as(client, _auth_cookies_with_csrf(user2.id)).put(
        f"/api/v1/entries/{entry.id}",
        json={"amount": 1.00},
        headers=_csrf_header(),
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_update_entry_negative_amount_rejected(client: AsyncClient, db_session: AsyncSession):
    """PUT /entries/{id} with negative amount must return 400/422."""
    user, budget = await _create_user_with_budget(db_session)
    entry = Entry(
        user_id=user.id,
        budget_id=budget.id,
        amount=10.00,
        type="expense",
        date=date(2026, 3, 1),
    )
    db_session.add(entry)
    await db_session.commit()

    resp = await _as(client, _auth_cookies_with_csrf(user.id)).put(
        f"/api/v1/entries/{entry.id}",
        json={"amount": -5.00},
        headers=_csrf_header(),
    )
    assert resp.status_code in (400, 422)


@pytest.mark.asyncio
async def test_update_entry_memo_change(client: AsyncClient, db_session: AsyncSession):
    """PUT /entries/{id} — updating memo to a new value."""
    user, budget = await _create_user_with_budget(db_session)
    entry = Entry(
        user_id=user.id,
        budget_id=budget.id,
        amount=10.00,
        type="expense",
        memo="old memo",
        date=date(2026, 3, 1),
    )
    db_session.add(entry)
    await db_session.commit()

    resp = await _as(client, _auth_cookies_with_csrf(user.id)).put(
        f"/api/v1/entries/{entry.id}",
        json={"memo": "new memo"},
        headers=_csrf_header(),
    )
    assert resp.status_code == 200
    assert resp.json()["data"]["memo"] == "new memo"


@pytest.mark.asyncio
async def test_update_entry_memo_clear(client: AsyncClient, db_session: AsyncSession):
    """PUT /entries/{id} — clearing memo with empty string sets it to null."""
    user, budget = await _create_user_with_budget(db_session)
    entry = Entry(
        user_id=user.id,
        budget_id=budget.id,
        amount=10.00,
        type="expense",
        memo="has a memo",
        date=date(2026, 3, 1),
    )
    db_session.add(entry)
    await db_session.commit()

    resp = await _as(client, _auth_cookies_with_csrf(user.id)).put(
        f"/api/v1/entries/{entry.id}",
        json={"memo": ""},
        headers=_csrf_header(),
    )
    assert resp.status_code == 200
    assert resp.json()["data"]["memo"] is None


@pytest.mark.asyncio
async def test_update_entry_omitting_memo_preserves_it(client: AsyncClient, db_session: AsyncSession):
    """PUT /entries/{id} — partial update omitting memo leaves it unchanged."""
    user, budget = await _create_user_with_budget(db_session)
    entry = Entry(
        user_id=user.id,
        budget_id=budget.id,
        amount=10.00,
        type="expense",
        memo="keep this",
        date=date(2026, 3, 1),
    )
    db_session.add(entry)
    await db_session.commit()

    resp = await _as(client, _auth_cookies_with_csrf(user.id)).put(
        f"/api/v1/entries/{entry.id}",
        json={"amount": 20.00},
        headers=_csrf_header(),
    )
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["amount"] == 20.0
    assert data["memo"] == "keep this"


# ── Idempotent create (client-generated id) ──────────────────────────────────


async def _count_entries(db: AsyncSession, user_id: uuid.UUID) -> int:
    from sqlalchemy import select, func
    result = await db.execute(select(func.count()).select_from(Entry).where(Entry.user_id == user_id))
    return result.scalar_one()


@pytest.mark.asyncio
async def test_create_entry_with_client_id_uses_it(client: AsyncClient, db_session: AsyncSession):
    user, _ = await _create_user_with_budget(db_session)
    entry_id = str(uuid.uuid4())

    resp = await _as(client, _auth_cookies_with_csrf(user.id)).post(
        "/api/v1/entries",
        json={"id": entry_id, "amount": 4.50, "type": "expense", "date": "2026-03-01"},
        headers=_csrf_header(),
    )
    assert resp.status_code == 200
    assert resp.json()["data"]["id"] == entry_id


@pytest.mark.asyncio
async def test_create_entry_replay_returns_same_row_without_duplicate(client: AsyncClient, db_session: AsyncSession):
    """A retried POST whose first response was lost must not create a second entry."""
    user, _ = await _create_user_with_budget(db_session)
    body = {"id": str(uuid.uuid4()), "amount": 4.50, "type": "expense", "date": "2026-03-01", "memo": "coffee"}

    first = await _as(client, _auth_cookies_with_csrf(user.id)).post("/api/v1/entries", json=body, headers=_csrf_header())
    replay = await _as(client, _auth_cookies_with_csrf(user.id)).post("/api/v1/entries", json=body, headers=_csrf_header())

    assert first.status_code == 200
    assert replay.status_code == 200
    assert replay.json()["data"] == first.json()["data"]
    assert await _count_entries(db_session, user.id) == 1


@pytest.mark.asyncio
async def test_create_entry_with_another_users_id_conflicts(client: AsyncClient, db_session: AsyncSession):
    owner, _ = await _create_user_with_budget(db_session)
    other, _ = await _create_user_with_budget(db_session)
    entry_id = str(uuid.uuid4())
    body = {"id": entry_id, "amount": 4.50, "type": "expense", "date": "2026-03-01"}

    await _as(client, _auth_cookies_with_csrf(owner.id)).post("/api/v1/entries", json=body, headers=_csrf_header())
    resp = await _as(client, _auth_cookies_with_csrf(other.id)).post("/api/v1/entries", json=body, headers=_csrf_header())

    assert resp.status_code == 409
    assert "4.5" not in resp.text  # never echoes the other user's row
    assert await _count_entries(db_session, other.id) == 0
