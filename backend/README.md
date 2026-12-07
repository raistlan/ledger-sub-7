# L₇ Backend

The FastAPI backend for Ledger Sub 7. Provides a JSON REST API for authentication, budget management, expense/credit entries, and weekly spend reports. Runs on Python with an async SQLAlchemy + PostgreSQL stack.

For full project setup (database, frontend, OAuth), see the [root README](../README.md).

## Tech

- **FastAPI** — async HTTP framework with automatic OpenAPI docs (`/docs`)
- **SQLAlchemy 2 (asyncio)** — async ORM with `asyncpg` driver
- **Alembic** — schema migrations
- **pydantic-settings** — config via `.env` file and environment variables
- **PyJWT + Google OAuth 2.0** — authentication
- **slowapi** — rate limiting
- **pytest + pytest-asyncio** — async test suite

## Getting Started

Activate the virtual environment and install dependencies:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Create a `.env` file in this directory:

```env
DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:5433/l7_dev
GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret
GOOGLE_REDIRECT_URI=http://localhost:8000/api/v1/auth/callback
JWT_SECRET=any-random-secret-string
JWT_EXPIRE_DAYS=14
FRONTEND_URL=http://localhost:5173
ENVIRONMENT=development
```

> **Note:** The local Docker database uses host port **5433** (see `docker-compose.yml` in the project root).

Run migrations and start the server:

```bash
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

OpenAPI docs are available at **http://localhost:8000/docs**.

## Running Tests

From the repo root:

```bash
scripts/infra-test.sh
```

The script uses the `db-test` service in `docker-compose.yml`, not the dev `db`:

- **PostgreSQL 18**, matching prod on Neon. The dev `db` is still PostgreSQL 16.
- Host port **5434**, data on tmpfs, compose profile `test`, compose project `l7-test`. The script starts the container, or reuses it if it is already running. Stop it with `docker compose -p l7-test down`.

Each run does three things:

1. Recreates the `l7_migrate` and `l7_test` databases.
2. Runs `alembic upgrade head`, `downgrade base` and `upgrade head` on `l7_migrate`. This checks that migrations apply on PG 18 and can be reversed.
3. Runs `pytest -q -x` against `l7_test`.

It prints the time for each phase.

The script exports its own `DATABASE_URL`, `TEST_DATABASE_URL` and test values for the other settings. These take precedence over `.env`, so a Neon URL in `.env` is never used. It refuses to run if any database URL resolves to a host other than `localhost` or `127.0.0.1`. It also checks that `localhost:5434` really is the container. It uses `backend/.venv`, or the main checkout's venv when run from a git worktree. Set `L7_VENV` to override.

The pre-commit hook (`.githooks/pre-commit.d/50-infra-tests`) runs the same script when a staged path matches `.githooks/infra-paths`. Enable it once per clone with `git config core.hooksPath .githooks`.

## Project Structure

```
backend/
├── app/
│   ├── main.py          # FastAPI app entry, middleware, router registration
│   ├── config.py        # Settings (pydantic-settings, reads .env)
│   ├── database.py      # Async engine and session factory
│   ├── models.py        # SQLAlchemy ORM models (User, Budget, Entry)
│   ├── dependencies.py  # Auth dependency: get_current_user
│   ├── limiter.py       # Rate limiting setup (slowapi)
│   └── routers/
│       ├── auth.py      # Google OAuth callback + /auth/me
│       ├── entries.py   # Expense/credit CRUD (/entries)
│       ├── budget.py    # Weekly budget GET/PUT (/budget)
│       └── reports.py   # Summary reports (/reports)
├── modules/             # Domain logic separated from HTTP layer
│   ├── entry/
│   ├── account/
│   └── user/
├── alembic/             # Migration scripts
├── alembic.ini
├── tests/
│   ├── conftest.py      # Async test client, test DB fixtures
│   ├── test_auth.py
│   ├── test_entries.py
│   ├── test_budget.py
│   ├── test_reports.py
│   └── test_week_utils.py
├── Dockerfile
└── requirements.txt
```

## API Overview

All routes are prefixed with `/api/v1`.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/auth/login` | Redirect to Google OAuth |
| GET | `/auth/callback` | OAuth callback; sets JWT cookie |
| GET | `/auth/me` | Current user info |
| POST | `/auth/logout` | Clear JWT cookie |
| GET | `/entries` | List entries (filterable by date range) |
| POST | `/entries` | Create entry |
| PUT | `/entries/{id}` | Update entry |
| DELETE | `/entries/{id}` | Delete entry |
| GET | `/budget` | Get weekly budget |
| PUT | `/budget` | Update weekly budget |
| GET | `/reports` | Weekly spend summaries |
