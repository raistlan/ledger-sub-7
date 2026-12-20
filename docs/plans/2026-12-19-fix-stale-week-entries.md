# Fix: show the right week's entries when the week changes

Date: 2026-12-19
Status: **approved** (owner, 2026-12-19)

## Problem statement

Loaders pick the week from the `localDate` cookie. The browser corrects the date
after the page loads, but nothing reloads the entries. The new week's label then
sits over another week's entries and total when:

- the cookie is missing (a browser restart) and the server's UTC date is in another week;
- the cookie is from last week;
- a tab is left open into a new week.

## Approach

- `useWeekRefresh(loaderToday, startDay)` follows the `localDate` store and
  returns `{ localToday, stale }`. `stale` means the loader's date and the
  browser's date are in different weeks.
- When they differ, it calls `revalidate()` from its store subscription. The
  subscription restarts only when the loader's date changes, so a reload that
  returns the same date can't loop.
- The list is replaced, not appended to: it covers exactly one week.
- A new day in the same week fetches nothing.
- While stale, home shows its skeleton and the default report shows `LOADING...`.

Out of scope: `clientLoader`, a timezone cookie, backend changes, and report
ranges picked by hand, which keep the dates shown under PERIOD. The wrong week
can still show for a moment before the JavaScript starts.

## Files affected

- `frontend/app/utils/weeks.ts` and test: `isSameWeek`
- `frontend/app/hooks/useWeekRefresh.ts` and test (new)
- `frontend/app/routes/home.tsx`
- `frontend/app/routes/reports.tsx`

## Acceptance criteria

- In a browser, home and the default report show the browser's week with a
  missing cookie, with last week's cookie, and after a tab crosses into a new week.
- A day change within the week sends no request.
- Lint, tests, typecheck and build pass.
