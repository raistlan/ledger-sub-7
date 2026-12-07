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

TRIGGER="${L7_INFRA_TRIGGER:-manual}" # the hook sets hook-fired
MATCHED="${L7_INFRA_MATCHED:-0}"
START_KIND=""
REPORTED=0

T_START=$(now_us)
PHASES=()
PHASE_ARGS=() # name=seconds, for the run history
phase_t0=0
phase_begin() { phase_t0=$(now_us); }
phase_end() {
  local us=$(($(now_us) - phase_t0))
  PHASES+=("$1 $(secs $us)${2:+ ($2)}")
  PHASE_ARGS+=("$1=$(printf '%d.%03d' $((us / 1000000)) $((us % 1000000 / 1000)))")
}
phases_csv() { (IFS=,; echo "${PHASE_ARGS[*]}"); }

LOG="$(mktemp)"
TIMINGS="$(mktemp)"
on_exit() {
  local status=$?
  # A run that failed before the report still goes into the history.
  if ((REPORTED == 0)) && command -v node >/dev/null; then
    node "$ROOT/.githooks/lib/infra-report.mjs" --phases "$(phases_csv)" --start "${START_KIND:-none}" \
      --trigger "$TRIGGER" --matched "$MATCHED" --outcome fail >/dev/null 2>&1 || true
  fi
  rm -f "$LOG" "$TIMINGS"
  local line="total $(secs $(($(now_us) - T_START)))"
  ((${#PHASES[@]})) && line="$(IFS='|'; echo "${PHASES[*]}" | sed 's/|/ · /g') · $line"
  echo "[infra-tests]  $( ((status == 0)) && echo ok || echo FAILED)  $line" >&2
}
trap on_exit EXIT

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
command -v node >/dev/null || fail "node not found" "install Node 24, then run again"
phase_end checks

# --- 0. config ------------------------------------------------------------------
# Drift checks (db-test settings, .env templates, Neon hosts). In the hook,
# .githooks/pre-commit.d/20-config has already run them on the staged content.
if [[ $TRIGGER == manual ]]; then
  phase_begin
  node "$ROOT/.githooks/lib/infra-config.mjs" --tree || exit 1
  phase_end config
fi

docker version --format '{{.Server.Version}}' >/dev/null 2>&1 ||
  fail "Docker is not running" "start Docker (Docker Desktop, or: sudo service docker start), then commit again"

# --- lock -----------------------------------------------------------------------
# Every clone and worktree on this machine shares one db-test container, and each
# run drops and recreates its databases: one run at a time.
phase_begin
LOCK="${XDG_RUNTIME_DIR:-/tmp}/l7-infra-test-$DB_PORT.lock"
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "[infra-tests]  waiting for another run to finish: $(cat "$LOCK.holder" 2>/dev/null || echo unknown)" >&2
  wait_s="${L7_INFRA_LOCK_WAIT:-60}" # override exists only to test the timeout
  flock -w "$wait_s" 9 ||
    fail "Another run holds the test DB ($(cat "$LOCK.holder" 2>/dev/null || echo unknown)) and has for over $wait_s s" \
      "wait for it to finish; if it is stuck, stop that process, then run again"
fi
echo "pid $$, $ROOT, started $(date -Iseconds)" >"$LOCK.holder"
phase_end lock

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
START_KIND=$([[ $state == reused ]] && echo warm || echo cold)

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

# l7_pytest_timings records exact per-test timings and the warning count.
phase_begin
if ! (cd "$BACKEND" && L7_TIMINGS_OUT="$TIMINGS" PYTHONPATH="$ROOT/.githooks/lib${PYTHONPATH:+:$PYTHONPATH}" \
  "$PY" -m pytest -q -x -p no:cacheprovider -p l7_pytest_timings) >&2; then
  phase_end tests "failed"
  fail "Backend tests failed (output above)" \
    "fix the first failure, then run scripts/infra-test.sh until it passes"
fi
phase_end tests

# --- 4. report ------------------------------------------------------------------
# Timing rules, sustained-regression checks, the pytest-warnings ratchet, history.
REPORTED=1
node "$ROOT/.githooks/lib/infra-report.mjs" --timings "$TIMINGS" --phases "$(phases_csv)" \
  --start "$START_KIND" --trigger "$TRIGGER" --matched "$MATCHED" --outcome ok || exit 1
