#!/usr/bin/env bash
# Backend tests on prod-like infrastructure (PostgreSQL 18, like Neon).
#
#   1. start:      start the db-test container (compose project "l7-test",
#                  port 5434), or reuse it if it is already running
#   2. migrations: on a fresh l7_migrate database, alembic upgrade head,
#                  downgrade base, upgrade head
#   3. tests:      the full backend pytest suite (-q -x) against l7_test
#
# Run it directly before committing infrastructure changes. The pre-commit hook
# (.githooks/pre-commit.d/50-infra-tests) calls it when a staged path matches
# .githooks/infra-paths.
#
# Never touches the dev `db` service. Every database URL is pinned to localhost:5434
# and the script refuses to run if the app or alembic would resolve any other host.
# The container is left running for the next run. Stop it with:
#   docker compose -p l7-test down
#
# Env: L7_VENV  path to a backend virtualenv (default: backend/.venv in this
#               checkout, then in the main worktree)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND="$ROOT/backend"
CALLER="${L7_INFRA_CALLER:-scripts/infra-test.sh}"

DB_HOST="${L7_INFRA_DB_HOST:-localhost}" # override exists only to test the localhost guard
DB_PORT=5434
COMPOSE=(docker compose -f "$ROOT/docker-compose.yml" -p l7-test --profile test)

now_us() { echo "${EPOCHREALTIME//[.,]/}"; }
secs() { printf '%d.%01ds' $(($1 / 1000000)) $(($1 % 1000000 / 100000)); }

T_START=$(now_us)
PHASES=()
phase_t0=0
phase_begin() { phase_t0=$(now_us); }
phase_end() { PHASES+=("$1 $(secs $(($(now_us) - phase_t0)))${2:+ ($2)}"); }

LOG="$(mktemp)"
report() {
  local status=$?
  rm -f "$LOG"
  local line="total $(secs $(($(now_us) - T_START)))"
  ((${#PHASES[@]})) && line="$(IFS='|'; echo "${PHASES[*]}" | sed 's/|/ · /g') · $line"
  echo "[infra-tests]  $( ((status == 0)) && echo ok || echo FAILED)  $line" >&2
}
trap report EXIT

fail() {
  printf '[infra-tests]  %s\n  Fix: %s\n  Hook: %s   (git log for history)\n' "$1" "$2" "$CALLER" >&2
  exit 1
}

# --- Preconditions ------------------------------------------------------------

phase_begin
VENV="${L7_VENV:-}"
if [[ -z $VENV ]]; then
  VENV="$BACKEND/.venv"
  if [[ ! -x $VENV/bin/python ]]; then
    # In a git worktree, fall back to the main checkout's venv.
    common="$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
    [[ -n $common && -x $(dirname "$common")/backend/.venv/bin/python ]] && VENV="$(dirname "$common")/backend/.venv"
  fi
fi
PY="$VENV/bin/python"
[[ -x $PY ]] || fail "Backend virtualenv not found at $VENV" \
  "create it: cd backend && python -m venv .venv && .venv/bin/pip install -r requirements.txt (or set L7_VENV)"

# Pin everything the app and alembic read. Exported variables take precedence over
# backend/.env in both pydantic-settings (app/config.py) and python-dotenv's
# load_dotenv() (alembic/env.py), so .env, which may hold the Neon URL, is never used.
export DATABASE_URL="postgresql+asyncpg://postgres:postgres@$DB_HOST:$DB_PORT/l7_migrate"
export TEST_DATABASE_URL="postgresql+asyncpg://postgres:postgres@$DB_HOST:$DB_PORT/l7_test"
export GOOGLE_CLIENT_ID=infra-test GOOGLE_CLIENT_SECRET=infra-test
export JWT_SECRET=infra-test-jwt-secret-not-used-anywhere-else JWT_EXPIRE_DAYS=14
export FRONTEND_URL=http://localhost:5173 ENVIRONMENT=test

# Localhost guard: resolve the URLs exactly as app/config.py and alembic/env.py
# will, and refuse anything that is not local.
if ! guard_out="$(cd "$BACKEND" && "$PY" - 2>&1 <<'PY'
import os, sys
from dotenv import load_dotenv
from sqlalchemy.engine import make_url

load_dotenv(".env")                # what alembic/env.py does: backend/.env, no override
from app.config import settings    # what the app and the tests' imports use

urls = {
    "alembic DATABASE_URL": os.environ["DATABASE_URL"],
    "app settings.DATABASE_URL": settings.DATABASE_URL,
    "pytest TEST_DATABASE_URL": os.environ["TEST_DATABASE_URL"],
}
bad = [f"{name} -> host {make_url(u).host!r}" for name, u in urls.items()
       if make_url(u).host not in ("localhost", "127.0.0.1")]
if bad:
    print("\n  ".join(bad))
    sys.exit(1)
PY
)"; then
  fail "Refusing to run: a database URL does not point at localhost
  $guard_out" "this script only runs against the local db-test container (localhost:$DB_PORT). Unset whatever overrides DATABASE_URL / TEST_DATABASE_URL."
fi

command -v docker >/dev/null || fail "docker not found" "install Docker, then commit again"
docker version --format '{{.Server.Version}}' >/dev/null 2>&1 ||
  fail "Docker is not running" "start Docker (Docker Desktop, or: sudo service docker start), then commit again"
phase_end checks

# --- 1. start -----------------------------------------------------------------

sysid_via_port() {
  (cd "$BACKEND" && "$PY" - "$DB_HOST" "$DB_PORT") <<'PY'
import sys, psycopg2
conn = psycopg2.connect(host=sys.argv[1], port=int(sys.argv[2]), user="postgres",
                        password="postgres", dbname="postgres", connect_timeout=5)
with conn, conn.cursor() as cur:
    cur.execute("SELECT system_identifier FROM pg_control_system()")
    print(cur.fetchone()[0])
PY
}

phase_begin
state=started
[[ -n "$("${COMPOSE[@]}" ps -q --status running db-test 2>/dev/null)" ]] && state=reused
up_args=()
for attempt in 1 2; do
  if ! "${COMPOSE[@]}" up -d --wait --wait-timeout 30 "${up_args[@]}" db-test >"$LOG" 2>&1; then
    cat "$LOG" >&2
    fail "db-test did not become healthy within 30 s" \
      "check: docker compose -p l7-test logs db-test (is port $DB_PORT already in use?)"
  fi
  CID="$("${COMPOSE[@]}" ps -q db-test)"

  # Make sure localhost:$DB_PORT really is this container. On WSL2, Docker starts
  # the container even when another local process holds the port; alembic and
  # pytest would then talk to that process. The forward stays broken after the
  # port frees up, until the container is recreated: so recreate once, then fail.
  sysid_container="$(docker exec "$CID" psql -U postgres -d postgres -Atc 'SELECT system_identifier FROM pg_control_system()' 2>/dev/null || true)"
  sysid_port="$(sysid_via_port 2>/dev/null || true)"
  [[ -n $sysid_container && $sysid_container == "$sysid_port" ]] && break
  if ((attempt == 2)); then
    fail "$DB_HOST:$DB_PORT does not reach the db-test container (another process may be listening on port $DB_PORT)" \
      "find it with: ss -ltnp 'sport = :$DB_PORT' (or docker ps) and stop it; then docker compose -p l7-test down, and run scripts/infra-test.sh"
  fi
  echo "[infra-tests]  $DB_HOST:$DB_PORT does not reach db-test; recreating the container once" >&2
  up_args=(--force-recreate)
  state=recreated
done
phase_end start "$state"

# --- 2. migrations --------------------------------------------------------------

phase_begin
docker exec "$CID" psql -U postgres -d postgres -q -v ON_ERROR_STOP=1 \
  -c 'DROP DATABASE IF EXISTS l7_migrate WITH (FORCE)' -c 'CREATE DATABASE l7_migrate' \
  -c 'DROP DATABASE IF EXISTS l7_test WITH (FORCE)' -c 'CREATE DATABASE l7_test' >"$LOG" 2>&1 || {
  cat "$LOG" >&2
  fail "Could not reset the l7_migrate / l7_test databases in db-test" \
    "restart the container: docker compose -p l7-test down, then run scripts/infra-test.sh"
}
for step in "upgrade head" "downgrade base" "upgrade head"; do
  # shellcheck disable=SC2086
  if ! (cd "$BACKEND" && "$PY" -m alembic $step) >"$LOG" 2>&1; then
    tail -n 40 "$LOG" >&2
    phase_end migrations "failed"
    fail "Migration failed on PostgreSQL 18: alembic $step" \
      "fix the migration in backend/alembic/versions/ (upgrade and downgrade must both work), then run scripts/infra-test.sh"
  fi
done
phase_end migrations

# --- 3. tests -------------------------------------------------------------------

phase_begin
if ! (cd "$BACKEND" && "$PY" -m pytest -q -x -p no:cacheprovider) >&2; then
  phase_end tests "failed"
  fail "Backend tests failed (output above)" \
    "fix the first failure, then run scripts/infra-test.sh until it passes"
fi
phase_end tests
