# Refactor: extract backend domain logic into `app/modules/`

Date: 2026-12-06
Status: **implemented**

## Problem statement

The backend has no layer between HTTP and the database. All logic lives inside
the endpoint functions in `app/routers/`. `CLAUDE.md` says domain logic belongs in
`app/modules/`, but that package was never created.

Because of that, pure logic can only be tested through an HTTP request backed by
a real Postgres. Of the 86 backend tests, only the 51 in `test_week_utils.py` run
without a database. This causes three problems:

- **Untested edge cases.** The amount rules (more than 2 decimal places, above
  999,999.99, exactly at the limit) and the report rounding have no tests. Each new
  case would need a database fixture, a user, a budget and an HTTP round-trip.
- **Duplication.** The amount validator is copied three times, twice in
  `routers/entries.py` (`EntryCreate`, `EntryUpdate`) and once in
  `routers/budget.py` (`BudgetUpdate`). The report entry serializer is written
  out twice in `routers/reports.py`.
- **Leftover debug logging.** `routers/reports.py` has `logger.error("rhs 1")`,
  `logger.error("rhs 2")` and `logger.error(ret)`, added in `de67935 fixing
  reports page`. The last one writes the user's whole report, including amounts
  and memos, to the production logs at ERROR level on every request.

## Approach

Extract only the logic worth unit-testing. Plain create/read/update/delete stays
in the routers, so this is **not** a full service layer: an "insert entry" service
would add ceremony without adding anything worth testing.

### Step 0: remove the debug logging (separate commit, ship first)

Delete the three `logger.error` calls in `routers/reports.py`. If nothing else in
the file uses `logger` and `logging`, remove them too. Unrelated to the refactor,
but it exposes user data, so it goes first and on its own.

### Step 1: `app/modules/amounts.py`

One validator for money amounts, replacing the three copies:

```python
MAX_AMOUNT = Decimal("999999.99")

def validate_amount(v: Decimal, field: str = "amount") -> Decimal:
    """Positive, at most MAX_AMOUNT, at most 2 decimal places. Raises ValueError."""
```

The Pydantic models keep their `@field_validator`s, but each one becomes a single
line calling `validate_amount(v, "amount")` or `validate_amount(v, "weekly_amount")`.
`EntryUpdate` keeps its `None` check before calling it.

**Key decision: error messages stay word-for-word the same.** They end up in the
API's `details[].reason`, which the frontend may display. Passing `field` keeps
"weekly_amount must be positive" for the budget and "amount must be positive" for
entries.

Rejected: a shared `Annotated[Decimal, AfterValidator(...)]` type. It removes the
wrapper methods too, but getting the field name into the message means reading
`ValidationInfo`, which is less obvious than one explicit call per model. The
saving is three one-line methods.

### Step 2: `app/modules/reports.py`

Move the pure parts of `GET /api/v1/reports/summary` out of the endpoint:

```python
MAX_DATE_RANGE_DAYS = 400

class InvalidReportRange(ValueError): ...

def validate_range(start: date, end: date) -> None: ...
def summarize(entries) -> dict:          # total_spent, total_credits, net_spent (rounded floats)
def serialize_entry(entry) -> dict:      # report entry shape (no budget_id), was written out twice
def build_summary(entries, start, end, group_by, week_start_day) -> dict:   # the "data" payload
```

The endpoint shrinks to: call `validate_range` (turning `InvalidReportRange` into
`HTTPException(400)` with the same message as now), run the query, and return
`{"data": build_summary(...)}`.

**Key decisions:**

- **The query stays in the router.** Report functions take a list of entries, so
  tests can pass in `Entry(...)` objects built in memory. SQLAlchemy models can be
  created without a session, so no database is needed.
- **Responses stay byte-for-byte identical.** Same keys, same order, same float
  rounding, same week ordering, same entry ordering (the query's `ORDER BY date,
  created_at` is kept as is).
- **The module raises a domain exception, not `HTTPException`.** That keeps
  FastAPI out of `modules/`, so the router decides the HTTP status.

### Not in scope

- `entries.py` `_get_user_budget_id`, ownership checks, and the CRUD bodies. These
  are thin queries, already covered by the endpoint tests.
- `auth.py` (`_issue_jwt`, `_upsert_user_and_budget`). Possible later, but this
  plan stays small.
- The pytest-asyncio `asyncio_default_fixture_loop_scope` deprecation warning.
  It's a one-line config fix, done separately.

## Test-first order (CLAUDE.md rule 2)

For each module: write `tests/test_<module>_module.py` first, see it fail on the
import, then implement until it passes, then point the router at the module. These
new tests must not use the `client` or `db_session` fixtures, so they run without
a database:

```bash
pytest tests/test_amounts_module.py tests/test_reports_module.py tests/test_week_utils.py
```

**`test_amounts_module.py`:** zero and negative rejected; `0.01` and exactly
`999999.99` accepted; `1000000.00` rejected; `1.234` rejected (3 decimal places);
`1.2`, `1` and `1.20` accepted; an exponent form such as `Decimal("1E+2")`
accepted (100); the field name appears in each message.

**`test_reports_module.py`:**
- `validate_range`: end before start rejected; exactly 400 days accepted, 401
  rejected; start equal to end accepted.
- `summarize`: expenses only, credits only, mixed, empty list (all `0.0`); net
  can go negative (more credits than expenses); rounding of e.g. `0.1 + 0.2`.
- `build_summary` flat: has `entries`, has no `weeks`, and entry order is kept.
- `build_summary` grouped by week: entries split correctly for a start day other
  than Sunday (e.g. Monday, with a Sunday entry landing in the previous week);
  weeks sorted ascending; each week's `week_end` matches `get_week_end`; per-week
  and overall totals both correct; an empty range gives `weeks: []`.

The existing endpoint tests in `test_reports.py`, `test_entries.py` and
`test_budget.py` stay **unchanged**, and passing them is the check that API
behaviour hasn't changed.

## Commits (ADR-011)

1. `fix(backend): remove debug logging that wrote report data to logs`
2. `refactor(backend): extract amount validation into modules/amounts`, with its tests
3. `refactor(backend): extract report aggregation into modules/reports`, with its tests

## Files affected

- `backend/app/modules/__init__.py` (new)
- `backend/app/modules/amounts.py` (new)
- `backend/app/modules/reports.py` (new)
- `backend/app/routers/entries.py`: validators call `validate_amount`
- `backend/app/routers/budget.py`: validator calls `validate_amount`
- `backend/app/routers/reports.py`: debug logging removed; endpoint calls `modules.reports`
- `backend/tests/test_amounts_module.py` (new)
- `backend/tests/test_reports_module.py` (new)
- `CLAUDE.md`: Modules vs Routers note no longer says `modules/` doesn't exist

## Acceptance criteria

- [x] No `logger.error` debug calls remain in `routers/reports.py`.
- [x] The amount validation rules exist in exactly one place (`modules/amounts.py`).
- [x] The new module tests pass with no database running.
- [x] The full backend suite passes against the real test database, with no
      changes to the existing endpoint tests. 110 passed (83
      existing + 27 new).
- [x] `routers/reports.py` `get_summary` is roughly 20 lines: validate, query,
      return.
- [x] Nothing under `app/modules/` imports FastAPI.

## Outcome

- Commits: `29d8c32` (debug logging), `9c884a9` (amounts), and the reports
  extraction after it.
- 27 new unit tests (14 amounts, 13 reports) run in about 0.05s with no database.
- Responses checked byte-for-byte: a throwaway script saved the output of 21
  `/reports/summary` requests (week start Sunday, Monday and Saturday; flat and
  weekly; empty ranges; both invalid-range errors) before and after the
  refactor, and the two saves matched.
- `get_summary` went from 100 lines to 26.
