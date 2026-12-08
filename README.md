<p align="center">
  <img src="frontend/public/icons/icon-192.png" alt="Ledger Sub 7 Logo" />
</p>

# Ledger Sub 7

A retro Win95-styled weekly budget tracker. Log expenses and credits, watch a pip bar fill up, and review historical spend reports — all in a dark-mode, monospace aesthetic.

## Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React Router v8 (SSR) + Vite 7 + TypeScript, on Node 24 |
| Styling | TailwindCSS v4 + custom Win95 theme (`win95.ts`) |
| Backend | FastAPI + SQLAlchemy (asyncio) + Alembic |
| Database | PostgreSQL 18 on Neon in production and in tests; PostgreSQL 16 for local dev |
| Auth | Google OAuth 2.0 + JWT cookies |
| Hosting | Google Cloud Run (`us-central1`), two services: `l7-frontend`, `l7-backend` |
| Mobile | Progressive Web App |

## Prerequisites

- Python 3.12 (the backend container's version)
- Node.js 24, with npm 11.21.3 (the frontend container's; another npm can write a lockfile `npm ci` rejects)
- Docker (for local PostgreSQL)
- A Google Cloud project with OAuth 2.0 credentials

## Local Setup

### 1. Start the database

```bash
docker compose up -d
```

Starts a PostgreSQL 16 instance. Host port is **5433**, container port is 5432. Data persists in a Docker volume across restarts.

### 2. Configure the backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Create `backend/.env`:

```env
DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:5433/l7_dev
GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret
JWT_SECRET=any-random-secret-string
JWT_EXPIRE_DAYS=14
FRONTEND_URL=http://localhost:5173
ENVIRONMENT=development
```

Run migrations and start the server:

```bash
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

### 3. Configure the frontend

```bash
cd frontend
npm install
```

Create `frontend/.env`:

```env
BACKEND_URL=http://localhost:8000
GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_REDIRECT_URI=http://localhost:5173/auth/callback
```

Start the dev server:

```bash
npm run dev
```

The app is now running at **http://localhost:5173**.

## Google OAuth Setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/) → APIs & Services → Credentials
2. Create an **OAuth 2.0 Client ID** (Web application)
3. Add `http://localhost:5173/auth/callback` (the frontend's callback route) as an **Authorized redirect URI**, plus the production frontend's `/auth/callback`
4. Copy the Client ID into `frontend/.env` and `backend/.env`, and the Secret into `backend/.env` only. The frontend sends the code to the backend, which exchanges it, so the secret never leaves the backend.

## Running Tests

### Backend

```bash
scripts/infra-test.sh    # from the repo root; requires Docker and backend/.venv
```

Starts (or reuses) a throwaway PostgreSQL 18 container on host port 5434, checks that migrations upgrade, downgrade and upgrade again, then runs the full pytest suite. It never touches the dev database on 5433. Stop the container with `docker compose -p l7-test down`.

### Frontend

```bash
cd frontend
npm test
```

### Lint and git hooks

```bash
npm install                            # once, from the repo root
git config core.hooksPath .githooks    # once per clone: enables the pre-commit hooks
npm run lint                           # lint every tracked file
npm run lint:test                      # test the lint rules and hooks
```

The pre-commit hook lints the staged files against `lint/baseline.json`, where existing violations are recorded and can only go down. When a commit touches server infrastructure, the hook also runs `scripts/infra-test.sh`.

## Deployment

Production runs on **Google Cloud Run** in `us-central1`, as two services built
from their own `Dockerfile`s: `l7-frontend` (served at
`https://ledgersub7.raistlanschade.com`) and `l7-backend`. Both scale to zero.
The database is **PostgreSQL 18 on Neon**.

There is no CI: merging to `main` deploys nothing. Deploy by hand, from the
service's directory, after pulling `main`, and only the service that changed:

```bash
cd frontend && gcloud run deploy l7-frontend --source . --region us-central1
cd backend  && gcloud run deploy l7-backend  --source . --region us-central1
```

- **Environment:** each service keeps its environment variables and secrets
  across deploys. The names are in `backend/.env.example` and
  `frontend/.env.example`.
- **Migrations:** these are not run on deploy. Before deploying a backend that
  needs one, run `alembic upgrade head` against Neon yourself.
- **Google sign-in:** the OAuth callback is the frontend's `/auth/callback`
  route. `GOOGLE_REDIRECT_URI` is set on `l7-frontend`, and must match a
  redirect URI registered in Google Cloud Console.

## Project Structure

```
ledger-sub-7/
├── docker-compose.yml       # Local PostgreSQL 16 (host port 5433); db-test, PostgreSQL 18 (5434)
├── lint/                    # Lint runner, ast-grep rules, baseline → see Lint and git hooks
├── scripts/                 # infra-test.sh (backend tests on PG 18), infra-stats.sh
├── docs/                    # Planning docs and design notes
├── backend/                 # FastAPI application → see backend/README.md
│   ├── app/
│   │   ├── main.py          # Entry point, middleware, router registration
│   │   ├── config.py        # Settings (reads .env via pydantic-settings)
│   │   ├── models.py        # SQLAlchemy ORM models
│   │   ├── dependencies.py  # Auth dependency (get_current_user)
│   │   ├── limiter.py       # Rate limiting (slowapi)
│   │   ├── routers/         # HTTP: auth, entries, budget, reports
│   │   ├── modules/         # Domain logic, no FastAPI or database (amounts, reports)
│   │   └── utils/           # Week boundaries (week.py)
│   ├── alembic/             # Database migrations
│   ├── tests/               # pytest async test suite
│   ├── requirements.txt
│   └── requirements-dev.txt # ruff
└── frontend/                # React Router v7 app → see frontend/README.md
    └── app/
        ├── routes/          # home, login, logout, settings, reports
        ├── components/      # UI components (W95Dialog, EntryRow, PipBar, …)
        ├── hooks/           # Custom React hooks (useCalculatorEntry, useLocalToday, …)
        ├── lib/             # Server-side API client
        ├── types/           # Shared TypeScript types
        └── utils/           # Pure utilities (calculator, fmt, weeks, win95)
```
