# Feat: pre-commit hook that runs backend tests on prod-like infrastructure

## Problem statement

The backend test suite needs a running Postgres and a test database that someone created by hand. Tests run only when someone remembers to run them. Two gaps make that riskier:

- **Local infrastructure doesn't match prod.** Prod runs PostgreSQL 18 on Neon. `docker-compose.yml` runs PostgreSQL 16, and the test DB lives inside the dev DB's container.
- **Migrations are never tested.** `tests/conftest.py` builds the schema with `Base.metadata.create_all`, not Alembic. Migrations first run for real when someone runs `alembic upgrade head` against Neon by hand before a deploy. A broken migration is found in prod.

When a commit touches server infrastructure (backend code, migrations, compose, requirements), something should start the right environment and prove the change works before it lands. That applies whether an agent or a person made the commit.

## Approach

### Decisions

1. **A separate hook, triggered by paths.**
   - `.githooks/pre-commit` becomes a small dispatcher that runs every executable in `.githooks/pre-commit.d/` in name order and stops at the first failure.
   - This plan adds `pre-commit.d/50-infra-tests`. The base lint hook from `2026-12-06-feat-rule-enforcement-linters.md` becomes `pre-commit.d/10-lint`, so lint failures come first.
   - `50-infra-tests` does nothing (exits 0 in milliseconds) unless a staged path matches the infrastructure manifest.
2. **The manifest is the set of rules for what counts as server infrastructure.** `.githooks/infra-paths` lists one glob per line, `#` comments allowed. Initial contents:
   - `backend/**`
   - `docker-compose.yml`
   - `.githooks/infra-paths`, `.githooks/pre-commit.d/50-infra-tests`, `scripts/infra-test.sh` (the hook covers itself)

   Adding paths is how the hook's coverage grows. The manifest and the hook script are protected files under decision 9 of the lint plan: agents need the owner's approval to edit them.
3. **"The right infrastructure" means a dedicated test database matching prod.**
   - A new `db-test` service in `docker-compose.yml` under the `test` profile, so plain `docker compose up` doesn't start it.
   - `postgres:18-alpine` (matches Neon's major version), host port **5434**, `POSTGRES_DB=l7_test`.
   - Data on **tmpfs** with `fsync=off`, `synchronous_commit=off`, `full_page_writes=off`. Every container start is clean and fast, and nothing is persisted.
   - A healthcheck runs `pg_isready`.
   - The dev `db` service (PostgreSQL 16, port 5433) is untouched. Upgrading dev to 18 is out of scope; note the mismatch in `CLAUDE.md`.
4. **"Light" means the hook does as little as possible.**
   - The hook only runs when the manifest matches.
   - The container is **reused if it's already running**, never torn down by the hook. Only the first commit of a session pays the start-up cost.
   - No image builds and no frontend tests.
   - The pytest run is quiet and stops at the first failure: `pytest -q -x`.
5. **The full environment means migrations, then tests.**
   - On a fresh, throwaway database (`l7_migrate`, dropped and recreated on each run), run `alembic upgrade head`, then `alembic downgrade base`, then `alembic upgrade head` again. This proves that migrations apply on PG 18 and can be reversed.
   - Then run the full backend pytest suite against `l7_test` with `TEST_DATABASE_URL` pointing at port 5434.
   - Check how `alembic/env.py` gets its URL (likely `DATABASE_URL` from `app.config`) and override it with an environment variable. Never let it reach `.env`'s Neon URL. Point the hook's env vars at localhost explicitly, and refuse to run if the resolved host isn't `localhost` or `127.0.0.1`.
6. **Test the staged content, not the working tree.** pytest runs on the working tree. If any tracked file under a matched manifest path has **unstaged** changes, the hook fails. The message says to stage or stash those changes. No automatic stashing, which risks losing work.
7. **Fail closed.**
   - If Docker isn't running, the venv is missing, or the container doesn't become healthy within 30 s, the hook fails with a message naming the fix.
   - The owner can skip with `L7_SKIP_INFRA_TESTS=1`. The skip message says agents must not set it and should stop and ask the user. When the lint plan's Bash guard lands, add this variable to the strings it denies, next to `--no-verify`.
8. **Agents and people can run it directly.** `scripts/infra-test.sh` does decisions 3 and 5 on its own, without the path check. The hook is just: match staged paths, then call the script. Agents should run the script before committing infrastructure changes so the hook holds no surprises.

### Failure message format

Same as the lint plan:

```
[infra-tests]  <what failed>
  Fix: <what to do>
  Hook: .githooks/pre-commit.d/50-infra-tests   (git log for history)
```

### Time budget

- No manifest match: under 100 ms.
- Warm container: under 20 s.
- Cold start: under 45 s.

The hook prints its total time, and the time for each phase (start, migrations, tests), on every run.

## Files affected

- `docker-compose.yml`: add the `db-test` service under profile `test`
- `.githooks/pre-commit`: new dispatcher (if the lint plan hasn't created it yet)
- `.githooks/pre-commit.d/50-infra-tests` (new)
- `.githooks/infra-paths` (new)
- `.githooks/lib/infra-match.mjs` (new): pure function from staged paths and manifest globs to matched paths, using Node 24's `path.matchesGlob`
- `.githooks/lib/infra-match.test.mjs` (new): `node --test`
- `scripts/infra-test.sh` (new)
- `CLAUDE.md`: in Commands → Backend Tests, document `scripts/infra-test.sh`, the `db-test` service, port 5434, `git config core.hooksPath .githooks`, and the PG 16 dev / PG 18 test mismatch
- `backend/README.md`: same test-DB update

## Acceptance criteria

- Tests are written first. `node --test '.githooks/lib/*.test.mjs'` covers (`node --test <dir>` treats the directory as a file and fails on Node 24):
  - a match and a non-match;
  - comment and blank lines in the manifest;
  - nested globs (`backend/**` matches `backend/app/routers/entries.py`);
  - a frontend-only commit matching nothing.
- A commit touching only `frontend/` runs `50-infra-tests` in under 100 ms and doesn't call Docker.
- A commit touching `backend/app/routers/entries.py`:
  - starts `db-test` if it isn't running;
  - runs upgrade/downgrade/upgrade on `l7_migrate`;
  - runs the full pytest suite;
  - prints the time for each phase.
- A deliberately broken migration or failing test blocks the commit with the message format above.
- Unstaged changes to a matched backend file block the commit with the "stage or stash" message.
- With Docker stopped, the hook fails with "start Docker", and doesn't skip silently.
- The script refuses to run when the database host isn't localhost.
- Measured warm and cold timings are recorded in this plan under "Results".
- The dev `db` service and its `pgdata` volume are unchanged.

## Results

Measured 2026-12-06 on WSL2 (Docker 29 / Compose v5, Node 24.13, Python 3.12), 110 backend tests. All acceptance criteria were checked end to end in a throwaway clone with `core.hooksPath .githooks`, making real commits. This repo's git config was not changed.

### Timings

| Case | Measured | Budget |
|---|---|---|
| No manifest match (frontend-only commit) | hook **19–24 ms** (first Node start of the session: 41–251 ms). Zero `docker` calls, checked with a logging `docker` shim on `PATH`. `git commit` itself takes ~380 ms here with or without the hook. | < 100 ms |
| Warm (container running) | **4.4–4.8 s**: checks 0.2 · start 0.8–0.9 (reused) · migrations 1.0–1.3 · tests 2.2–2.6 | < 20 s |
| Cold (container stopped, image cached) | **5.9–6.3 s**: start 2.2–2.3 (started) | < 45 s |
| Cold, first ever (pulls `postgres:18-alpine`) | **43.5 s**: start 35.8 s. Depends on the network. | < 45 s |
| Port 5434 forward broken, recreated once | 7.5 s | n/a |

The script prints one line per run, e.g. `[infra-tests]  ok  checks 0.2s · start 0.9s (reused) · migrations 1.1s · tests 2.3s · total 4.6s`. The hook adds `hook total`.

### Acceptance checks (all in the scratch clone)

- `node --test '.githooks/lib/*.test.mjs'`: 17 tests. The 16 with real assertions failed against a stub first; all 17 pass now.
- Frontend-only commit: no-op, see above.
- Backend commit (`backend/app/routers/entries.py`) after `docker compose -p l7-test down`: started db-test, ran up/down/up, ran 110 tests, printed phases, commit landed. A `docker-compose.yml`-only commit also triggers the hook.
- Migration whose `downgrade` drops a misspelled column: blocked at `alembic downgrade base` with the standard message. A deliberately failing test: blocked, pytest output shown, stopped at the first failure.
- Unstaged edit to `entries.py` while `main.py` is staged: blocked with "stage them (git add) or stash them (git stash push --keep-index)".
- Docker unreachable: blocked with "Docker is not running … start Docker". Simulated with `DOCKER_HOST=unix:///nonexistent.sock`; the real daemon was not stopped because it runs other projects' containers.
- Non-local host (`L7_INFRA_DB_HOST=ep-….neon.tech`): refused before Docker or any connection. The message names each URL and its resolved host.
- Missing venv: blocked, with a fix naming the venv command and `L7_VENV`.
- Dispatcher: a `10-*` script runs before `50-infra-tests`, a failing one aborts the commit, and non-executable files are ignored.
- Dev `db` (PG 16, `ledger-sub-7_pgdata`): same container, never restarted. The compose diff only adds lines.

### Surprises and changes from the approach above

1. **`path.matchesGlob` skips dot-segments.** `backend/**` did not match `backend/.dockerignore`. The matcher rewrites leading dots in both path and glob before matching (tested).
2. **Fixed compose project `l7-test`.** Compose names projects after the directory, so a worktree or second clone would try to start a second `db-test` on 5434. The script always uses `-p l7-test`, so every checkout shares one container. Stop it with `docker compose -p l7-test down`. A plain `docker compose --profile test up db-test` from the repo root would create a second, conflicting one. The docs only mention the script.
3. **WSL2 port conflict.** Docker starts the container even when another local process already holds 5434. `localhost:5434` then reaches that process: alembic hung for 56 s and the failure was blamed on the migration. Even after the port frees up, the forward stays broken until the container is recreated. Added: after start, compare `pg_control_system().system_identifier` read over TCP on localhost:5434 with the same value read via `docker exec`. On a mismatch, recreate once (`--force-recreate`); if it still doesn't match, fail and name the port.
4. **Localhost guard resolves URLs as the code does.** Exported env vars beat `.env` in both pydantic-settings and `load_dotenv()` (no override). The guard imports `app.config.settings` and calls `load_dotenv('.env')` the way `alembic/env.py` does, then checks every resolved host. `find_dotenv()` crashes when Python reads a script from stdin, so the path is explicit.
5. **All settings pinned.** Besides the two DB URLs, the script exports test values for `GOOGLE_*`, `JWT_*`, `FRONTEND_URL` and `ENVIRONMENT=test`. Tests don't depend on them, and this lets the script run in a worktree or clone with no `.env`.
6. **Venv lookup:** `L7_VENV`, then `backend/.venv`, then the main checkout's `backend/.venv` (via `git rev-parse --git-common-dir`), so agent worktrees work. The worktree fallback was not exercised. The clone test used `L7_VENV`.
7. **`docker info` takes 1.4 s here**; `docker version` takes 0.03 s and fails the same way when the daemon is down. Switched.
8. Both `l7_migrate` and `l7_test` are dropped and recreated each run, so an aborted earlier run can't leave state behind. pytest runs with `-p no:cacheprovider` so it doesn't leave `.pytest_cache` in clean worktrees.
9. Staged paths use `--no-renames`, so a rename or deletion out of `backend/` triggers the hook. The manifest also lists `.githooks/lib/infra-match.mjs`, since the hook depends on it.
10. With the skip variable set, the hook prints the skip message only when the manifest matches. Frontend-only commits still get the one-line no-op.

### Open

- `alembic check` against the migrated DB reports drift: foreign keys named with schema `public` in the models but not in migration 001 (probably noise), and `ix_entries_budget_id_date`, which is in the migration but not the models. The hook does not run `alembic check`. Adding it needs those fixed first.
- The root `README.md` still documents the old test setup (`l7_test` in the dev `db`, port 5433). It wasn't in this plan's file list. That setup still works.
- The original checkout has a local `core.hooksPath` = `<repo>/.git/hooks` (no custom hooks there). `git config core.hooksPath .githooks` replaces it.
- Pre-existing warnings in the pytest output: pytest-asyncio `asyncio_default_fixture_loop_scope` unset, plus 23 httpx per-request-cookies deprecations.
