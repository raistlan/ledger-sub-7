# Refactor: split `routes/reports.tsx` and `routes/settings.tsx`

Date: 2026-12-07
Status: **implemented** 2026-12-07; the owner's manual check in the browser is still to do

## Problem statement

Two routes are still over the 300-line limit that CLAUDE.md Rule 3 sets and the
`route-length` lint check enforces:

| Route | Lines | Over 300 |
|---|---|---|
| `reports.tsx` | 372 | 72 |
| `settings.tsx` | 314 | 14 |

These counts are baselined. Each file can shrink but not grow, so today any
change that adds a line to either one fails the pre-commit hook. That's the
same friction `home.tsx` had before its split
(`2026-12-07-refactor-home-route-split.md`).

`reports.tsx` also holds the one piece of untested date logic in the frontend:
`computeRange()`, which turns "LAST WEEK", "THIS MONTH" and so on into start
and end dates. Month and year boundaries, and the user's `week_start_day`,
make it easy to get wrong.

## Approach

Same method as the `home.tsx` split:
- the behaviour stays the same, and nothing changes visually;
- one commit per step;
- tests first;
- the pre-commit hook lowers the baselines on each commit.

### Steps

1. **`utils/reportRange.ts`**, from `reports.tsx` (~46 lines). The `Range` type
   and `computeRange()` move unchanged. They're pure functions, so they get
   tests first, written against today's behaviour:
   - THIS WEEK and LAST WEEK, for `week_start_day` 0 (Sunday) and 1 (Monday),
     including a "today" that falls on the start day;
   - LAST WEEK across a month and a year boundary;
   - THIS MONTH and LAST MONTH, including January (last month is the previous
     December) and month lengths (28/29/30/31);
   - THIS YEAR;
   - the `groupBy: "week"` that the month and year ranges set.

2. **`components/TitleBar.tsx`**, shared by both routes (~30 lines out of
   each). `reports.tsx` and `settings.tsx` have identical title bars: a ◄ back
   button to `/`, then the title. It takes `{ title }` and navigates home
   itself. Tests: it shows the title, and the button navigates to `/` (with a
   mocked `useNavigate`, or rendered inside a memory router).

   After this step `settings.tsx` is ~284 lines, under the limit.

3. **`components/RangeSelector.tsx`**, from `reports.tsx` (~90 lines): the
   range buttons and the MORE dropdown. It takes `{ range, onChange }` and owns
   `showMoreDropdown` itself, since it's a dropdown, not a dialog (CLAUDE.md).
   The `useFetcher` call stays in the route. Tests: each range button calls
   `onChange` with its range; MORE opens the dropdown, and choosing an item
   calls `onChange` and closes it.

   After this step `reports.tsx` is ~210 lines.

4. **`components/WeekStartSelect.tsx`** (unblocked: its colors are now `colors.selectedText` / `selectedBg`, `141f7d1`), from `settings.tsx`
   (~80 lines): the WEEK STARTS ON dropdown. It isn't needed for the limit. It
   uses two colors with no palette name (`#aaccff` and `#1a1a2e`, the selected
   day), so it waits until those are named. A component file starts with no
   hex allowance.

**Expected result:** `reports.tsx` ~210 lines, `settings.tsx` ~284 lines, and
both `route-length` baseline entries at 0.

### Key decisions

- **`computeRange` becomes a util, not a hook.** It's pure: Rule 3 puts it in
  `utils/`, and its tests need no React.
- **One `TitleBar` for both routes.** The two copies are identical, and a third
  route would copy it again. `home.tsx` has no such bar (it uses the app-wide
  title bar in `root.tsx`), so it isn't touched.
- **The data loading stays in the routes:** the loaders, `useFetcher` for range
  changes (it prevents an out-of-order response race), and the settings form
  `action`.

## Files affected

- `frontend/app/routes/reports.tsx`, `frontend/app/routes/settings.tsx`
- `frontend/app/utils/reportRange.ts` + `.test.ts` (new)
- `frontend/app/components/TitleBar.tsx` + `.test.tsx` (new)
- `frontend/app/components/RangeSelector.tsx` + `.test.tsx` (new)
- optional: `frontend/app/components/WeekStartSelect.tsx` + `.test.tsx` (new)
- `lint/baseline.json`: lowered by the pre-commit hook only
- this plan

## Acceptance criteria

- Both routes are 300 lines or fewer, and their `route-length` baseline
  entries are 0.
- `computeRange` has the tests listed in step 1, passing before and after the
  move.
- Each new component has at least one behaviour test.
- `npm test`, `npm run typecheck`, `npm run build` and `npm run lint` pass
  after every commit.
- Owner's manual check in `npm run dev`:
  - reports: each range, including the MORE dropdown, shows the same totals
    and entries as before;
  - settings: save the budget and the week start, log out;
  - both back buttons return home.

## Results (2026-12-07)

| Step | Commit | `reports.tsx` | `settings.tsx` |
|---|---|---|---|
| before | | 372 | 314 |
| palette names for step 4's colors | `141f7d1` | | |
| 1 `utils/reportRange.ts` | `540a8be` | 327 | |
| 2 `TitleBar` | `25ad93b` | 296 | 283 |
| 3 `RangeSelector` | `7601280` | **196** | |
| 4 `WeekStartSelect` | `d4bb6ac` | | **193** |

Both `route-length` baseline entries reached 0 at step 2. No route in the
frontend is over 300 lines now.

- **Tests:** 21 new, written before each move. `reportRange`: 8
  characterization tests. `TitleBar`: 2. `RangeSelector`: 4.
  `WeekStartSelect`: 3. Frontend total: 153. `npm test`, `typecheck`, `build`
  and `npm run lint` pass.
- **Changes from the plan:**
  - `TitleBar`'s test mocks `useNavigate`, not a memory router.
  - `WeekStartSelect` also takes the WEEK STARTS ON label and the hidden
    `week_start_day` input, so the form still posts the same field.
  - The routes drop `useNavigate`, `raisedBorder`, `W95Btn` and the
    `WeekStartDay` type, imports that only the moved code used.
