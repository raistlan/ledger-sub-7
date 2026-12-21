# Feature: monthly grouping on the reports page

Date: 2026-12-21
Status: **approved** (owner, 2026-12-21), with LAST YEAR added

## Problem statement

The reports page only groups by week. THIS YEAR is a list of up to 53 weeks, so
there is no way to see what a month cost next to the others without querying the
database by hand.

## Approach

- **THIS YEAR groups by month instead of week.** THIS MONTH and LAST MONTH stay
  grouped by week. No new button or toggle: grouping still follows the range.
- **API:** `GET /reports/summary` also accepts `group_by=month`. It returns
  `months`, shaped like `weeks`: `month_start`, `month_end`, `entries` and the
  three totals. `group_by=week` responses don't change.
- Months are calendar months. `week_start_day` has no effect on them.
  `month_start` and `month_end` are the full month, even when the requested
  range covers part of it, as `weeks` already does. Only entries in the range
  count. Months with no entries are left out, also like weeks.
- **UI:** each month has the same separator row as a week, reading
  `── DEC 2026 … $net ──`, with its entries below. The separator and its entries
  move out of `reports.tsx` into a `ReportGroup` component used by both.
- The month label is built from the date string, not from a UTC-parsed `Date`,
  which would show the previous month in US time zones.
- No migration.

- **LAST YEAR** joins THIS YEAR in the MORE... menu, also grouped by month.

Not included: custom ranges and collapsible months.

## Files affected

In build order, tests first at each step:

- `backend/app/utils/month.py` (new), `backend/tests/test_month_utils.py` (new)
- `backend/app/modules/reports.py`, `backend/tests/test_reports_module.py`
- `backend/app/routers/reports.py`, `backend/tests/test_reports.py` (the test
  that expects `month` to be rejected switches to another invalid value)
- `docs/PLANNING.md`: the `group_by` parameter
- `frontend/app/types/api.ts`: `MonthSummary`, `ReportSummary.months`
- `frontend/app/utils/reportRange.ts` and test: THIS YEAR and LAST YEAR send `month`
- `frontend/app/components/RangeSelector.tsx` and test: LAST YEAR
- `frontend/app/utils/months.ts` and test (new): the month label
- `frontend/app/components/ReportGroup.tsx` and test (new)
- `frontend/app/routes/reports.tsx`

## Acceptance criteria

- THIS YEAR and LAST YEAR show one section per month that has entries, oldest first, each
  with its net total. The monthly nets add up to the NET at the top.
- Entries on the first and last day of a month land in that month, including
  December and a leap-year February.
- The week and month ranges look the same as before.
- An unknown `group_by` is still rejected with 400.
- `scripts/infra-test.sh`, Jest, typecheck, lint and build pass.

## Deploy

Backend first, then frontend: the current backend rejects `group_by=month`, so
THIS YEAR would fail in between if the frontend went first.
