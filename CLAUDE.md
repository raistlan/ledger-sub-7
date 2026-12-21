# CLAUDE.md

This file provides guidance to Claude Code when working in this repository. These rules are non-negotiable — follow them exactly.

---

## Project Overview

**Ledger Sub 7 (L₇)** is a retro Win95-styled weekly budget tracker. Log expenses/credits, watch a pip bar fill up, review historical spend reports. Dark-mode, monospace aesthetic throughout.

- **Frontend:** React Router v8 (SSR) + Vite 7 + TypeScript + TailwindCSS v4, on Node 24
- **Backend:** FastAPI + SQLAlchemy (asyncio) + Alembic + PostgreSQL 18 (prod on Neon; local dev runs PostgreSQL 16 via docker-compose)
- **Auth:** Google OAuth 2.0 + JWT httpOnly cookies
- **Deployment:** Google Cloud Run, two services (`l7-frontend`, `l7-backend`) in `us-central1`, each built from its own `Dockerfile`. Scale to zero. Frontend served at `https://ledgersub7.raistlanschade.com`
- **Mobile:** PWA (Progressive Web App)

---

## Commands

### Frontend (run from `frontend/`)

```bash
npm install          # Install dependencies
npm run dev          # Dev server with HMR → http://localhost:5173
npm run build        # Production build
npm run typecheck    # Run React Router typegen + tsc
npm test             # Run Jest tests
```

Requires `frontend/.env` (template: `frontend/.env.example`):
```
BACKEND_URL=http://localhost:8000
GOOGLE_CLIENT_ID=
GOOGLE_REDIRECT_URI=
```

Use the same npm as the container (`node:24-alpine` ships npm 11.21.3). A lockfile written by a different npm version can make `npm ci` fail in the Cloud Run build.

### Backend (run from `backend/`)

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

alembic upgrade head                         # Run migrations
uvicorn app.main:app --reload --port 8000    # Dev server → http://localhost:8000
```

OpenAPI docs: `http://localhost:8000/docs`

Requires `backend/.env` — see `backend/README.md` for the full template.

### Database

```bash
docker compose up -d    # Start PostgreSQL on host port 5433
```

### Backend Tests

```bash
scripts/infra-test.sh    # from the repo root
```

The script starts the `db-test` container, or reuses it if it is already running. Then it runs `alembic upgrade head`, `downgrade base` and `upgrade head` on a throwaway `l7_migrate` database. Last, it runs the full backend pytest suite against `l7_test`. Run it before committing any change to server infrastructure.

- `db-test` is PostgreSQL 18 (Neon's major version), on host port **5434**, with data on tmpfs. It is under the compose profile `test` and the fixed project `l7-test`, so plain `docker compose up` doesn't start it. Stop it with `docker compose -p l7-test down`.
- The dev `db` service is still PostgreSQL 16 on port 5433. Prod and tests run 18.
- The script pins every database URL to `localhost:5434` and refuses to run against any other host. `backend/.env` is never used for the database.
- The pre-commit hook runs this script when a staged path matches `.githooks/infra-paths` (see Lint below to enable the hooks). Unstaged changes to a matched file block the commit. Stage or stash them.
- Matcher tests: `node --test '.githooks/lib/*.test.mjs'`.

### Lint (run from the repo root)

```bash
npm install                            # once: lint tooling (root package.json)
git config core.hooksPath .githooks    # once per clone (worktrees share it): enables the pre-commit hooks
npm run lint                           # every tracked file, against the baseline
npm run lint:test                      # rule fixtures + lint/hook tests, including time budgets
```

- Each project rule is one ast-grep file in `lint/rules/`, with fixtures in `lint/rule-tests/`. Failing fixtures are copied from real violations.
- To codify a new convention, add a rule and its fixtures. Adding is free; changing an existing rule, hook or setting needs the owner's approval.
- oxlint's type-aware rules (such as `no-floating-promises`) run on `frontend/` files and need `npm install` in `frontend/`.
- The pre-commit hook lints the staged files. Claude Code hooks (`.claude/settings.json`) lint each file right after an edit and guard the lint setup.

### Deploy

There is no CI. Merging to `main` does not deploy anything. Deploy by hand from the service's directory, after pulling `main`:

```bash
cd frontend && gcloud run deploy l7-frontend --source . --region us-central1
cd backend  && gcloud run deploy l7-backend  --source . --region us-central1
```

Each service keeps its existing env vars and secrets across deploys. Only deploy the service that changed. Migrations are not run on deploy: run `alembic upgrade head` against Neon yourself before deploying a backend that needs them.

---

## Rules

### 1. Keep a Plan for Every Significant Change

Before starting any non-trivial task (new feature, refactor, bug fix with multiple moving parts), create a plan file at:

```
docs/plans/YYYY-MM-DD-<type>-<short-slug>.md
```

Plan files must include:
- **Problem statement** — what's broken or missing and why it matters
- **Approach** — the solution strategy with key decisions called out
- **Files affected** — list every file that will change
- **Acceptance criteria** — how to know the work is done

Do not start writing code until the plan is agreed upon. Update the plan as understanding changes — it is a living document, not just a pre-work artifact. When a later change replaces a plan, move it to `docs/plans/archive/` with a note at the top saying what became of it (see the README there).

### 2. Testing Strategy

**Unit tests only. No E2E.** (ADR-014)

**Write tests first.** Before implementing a function, endpoint, or hook, write the test that defines what "correct" looks like. This forces the interface to be designed before the internals, catches ambiguity in the spec early, and means the implementation is done when the tests pass — not when it "looks right."

The order is: write a failing test → implement until it passes → refactor.

**Backend (pytest):**
- At least one test per endpoint and per utility function
- Test both success and failure cases where non-trivial
- Focus on: week calculation utilities, API endpoint responses, validation logic
- Run with a real test database — do not mock the database layer

**Frontend (Jest + React Testing Library):**
- At least one test per custom hook and utility function
- Components: test behaviour, not rendering snapshots
- Focus on: form validation, data formatting, error states, hook logic
- Test files live next to the source file (e.g., `utils/weeks.test.ts`)

**Coverage:** No hard threshold. Goal: every unit has at least one test proving it works.

New code without tests is incomplete. Existing code being modified should gain tests if it doesn't have them.

### 3. Component and Hook Organization

Route files are orchestration only. Do not let them grow into monoliths.

- **Logic → hooks:** Any stateful or side-effectful logic that can be named belongs in `frontend/app/hooks/`
- **UI → components:** Any reusable or sufficiently complex JSX belongs in `frontend/app/components/`
- **Utilities → utils:** Pure functions (no React) belong in `frontend/app/utils/`
- **Types → types/api.ts:** Shared TypeScript types for API shapes

If a route file exceeds ~200–300 lines, it almost certainly needs to be broken up.

### 4. Build Back-to-Front

Never touch frontend UI for a feature until the API it depends on is complete and tested.

Order:
1. Database (migration, model)
2. Business logic (backend module or router utility)
3. API route (FastAPI router, request/response shapes)
4. Frontend API client (`lib/api.server.ts`)
5. Frontend hooks
6. Frontend components/route

### 5. Small, Focused Commits (ADR-011)

Each commit should do one thing. A migration, a router change, a component extraction — not all at once. This makes review and bisect tractable.

### 6. Where a Rule Lives

Ask of every rule: would learning it after writing the code mean rewriting the code?

- **Yes → it stays in this file.** Rules that shape a design up front: module boundaries, the API envelope, the dialog state machine. Keep each to the sentence that shapes the design.
- **No → it lives in a linter or check, not here.** Rules whose violations are fixed in place: a literal, a call, an import. The check's failure message explains the rule and the fix.

When a check starts enforcing a rule, trim the rule here to its design-shaping sentence, or remove it if it has none. Don't record when or why a check was added: the git history of the check's file is that record.

---

## Architecture Notes

### Frontend Patterns

**Win95 Styling:** Use `utils/win95.ts` constants (`colors`, `font`, border helpers) for all UI.

**Dialog State Machine:** Modal state is managed as a single `dialogPhase` string union, not separate open/close booleans. When adding a new dialog, extend the union — don't introduce a new independent boolean. Dropdown menus aren't dialogs: they may keep their own boolean.

**Deferred Loading:** Use React Router's `<Await>` + `<Suspense>` for data that can load progressively. Parallelize critical data fetches; defer anything non-blocking.

**Edit via useFetcher:** Entry edits use `useFetcher` (not navigation) so the URL doesn't change. See `hooks/useEditEntryDialog.ts` for the pattern.

**Date Handling:** The frontend determines the user's local date and passes it to the API as `YYYY-MM-DD`. The backend trusts it. Never use `new Date()` server-side to determine "today" — use `useLocalToday` hook in the browser or read the session date cookie in SSR loaders.

**Calculator Input:** `utils/calculator.ts` evaluates math expressions. If the result is negative, a confirmation dialog fires. If it has >2 decimal places, a rounding dialog fires. Both are handled in the dialog state machine in `hooks/useCalculatorEntry.ts`.

### Backend Patterns

**Authentication:** JWT stored in httpOnly cookie. `get_current_user` dependency in `dependencies.py` validates it on protected routes.

**Week Boundaries:** `app/utils/week.py` provides `get_week_start()` and `get_week_end()` — always use these, never inline the modulo arithmetic.

**Entry Ordering:** `ORDER BY date ASC, created_at ASC` — date first, then insertion order within the same day.

**Modules vs Routers:** HTTP request/response handling belongs in `routers/`. Business logic (validation, aggregation, domain rules) belongs in `modules/`. When a router starts accumulating domain logic, move it. `app/modules/` must not import FastAPI or open database sessions. Take plain values or already-queried rows, and raise plain exceptions for the router to turn into HTTP errors. That keeps its tests free of the database.

**API Shape:** All endpoints return `{ "data": ... }` for success and `{ "error": { "code": ..., "message": ..., "details": [...] } }` for errors. Follow this envelope — do not return bare objects.

### Data Model

```
User      — id, email, name, google_id, week_start_day (0=Sun…6=Sat)
Budget    — id, user_id, name, weekly_amount, UNIQUE(user_id) for v1
Entry     — id, user_id, budget_id, amount, type (expense|credit), memo, date, created_at
```

Weeks run from the user's configured `week_start_day`. All week boundary logic must respect this setting.

---

## Key Reference Docs

- `docs/PLANNING.md` — All ADRs and architectural decisions. Read before proposing structural changes.
- `docs/PORTING_PLAN.md` — UI porting guide (Win95 component patterns, known bugs, screen layouts).
- `backend/README.md` — Backend setup, env vars, test DB setup.
- `frontend/README.md` — Frontend patterns, styling conventions, testing setup.
