# Refactor: split `routes/home.tsx` into hooks and components

Date: 2026-12-07
Status: **implemented** (approved by the owner 2026-12-07); the manual check in the browser is still to do

## Problem statement

`frontend/app/routes/home.tsx` is 878 lines. CLAUDE.md Rule 3 says route files
are orchestration only, and that a route over ~200–300 lines needs to be broken
up. The new `route-length` lint check (lint/lib/structure.mjs) baselines it at
578 lines over the 300 limit. The file can't grow now, and the allowance shrinks
with every extraction.

The size costs more than looks:
- **Mixed concerns.** The calculator logic (expression handling and the dialog
  state machine) sits in the same component as JSX for four unrelated regions,
  so any change to one means reading all of it.
- **No tests.** None of `home.tsx` is tested. `handleKey` and the
  negative/partial-cents dialog flow are the riskiest logic in the frontend
  (CLAUDE.md "Calculator Input"), and they can't be tested while they live
  inside the route component.

## What's in the file today

| Lines | Block | Size |
|---|---|---|
| 30–112 | `meta`, `loader`, `action` | ~85 |
| 114–124 | `DialogPhase`, `PendingEntry` types | ~10 |
| 125–189 | `headerStyle`, `HomeEntriesSkeleton` | ~65 |
| 190–348 | `HomeEntriesSection` (header, pip bar, entry list, scroll and selection effects) | ~159 |
| 349–529 | `HomePage` state and handlers: calculator, dialogs, edit, logout | ~180 |
| 530–601 | Shell, `<Suspense>`/`<Await>`, kebab button | ~70 |
| 602–778 | Calculator JSX: type toggle, display, keypad, memo input | ~176 |
| 779–851 | Kebab menu | ~73 |
| 852–878 | Dialogs | ~27 |

## Approach

The behaviour stays exactly the same: no visual or functional changes. It's a
pure move into hooks and components, as Rule 3 lays out. Each step is one
commit (Rule 5), and the lint ratchet lowers the `route-length` allowance
automatically on each one, so the baseline records progress.

**Tests come first** (Rule 2). The calculator logic gets its tests as a hook
*before* it moves. They're written against the behaviour as it is today
(characterization tests), so the move is proven not to change it. Components
get behaviour tests (clicks call handlers, the right region shows), not
snapshots.

### Steps

1. **`hooks/useCalculatorEntry.ts`** (~150 lines out). It holds the state
   (`display`, `entryType`, `showMemo`, `memoText`, `pendingExpr`,
   `dialogPhase`, `pendingEntry`), plus `handleKey`, `commitEntry` and the
   dialog handlers (cancel, round down/up, make positive, add as credit). The
   `DialogPhase` and `PendingEntry` types move with it. It takes
   `{ localToday, isSubmitting, onCommit(entry) }`. The route's `onCommit`
   builds the `FormData` and calls `submit`, so the hook stays free of React
   Router and is testable with `renderHook`.

   Tests (written first, against current behaviour):
   - digits and operators append; a double operator replaces the last one; a
     leading operator is ignored; `BS` deletes the last character;
   - `=` on an invalid expression shows `ERR`, then clears (fake timers);
   - `=` on a negative result opens `negative`; make positive and add as credit
     commit with the right amount and type;
   - `=` on a result with more than 2 decimals opens `partial_cents`; round
     down and round up commit floor/ceil to the cent;
   - `=` on a valid result commits it rounded, with `localToday` as the date,
     and resets the state;
   - `MEMO` only opens for a positive result; input is ignored while the memo
     is open or a submission is in flight.

   **The edit dialog shares `dialogPhase`.** `"edit"` is one of its values, and
   opening the edit dialog sets it. So the hook owns the whole union and
   exposes `openEdit()` / `closeEdit()`, and `useEditEntryDialog` stays as it
   is. The state machine stays a single string union (CLAUDE.md "Dialog State
   Machine").

2. **`components/HomeEntries.tsx`** (~225 lines out): `HomeEntriesSkeleton`,
   `HomeEntriesSection` and `headerStyle` move as they are. Both are already
   self-contained components with props, so this is a cut and paste plus
   imports. Tests: the skeleton renders the budget header without entries; the
   section selects an entry on click, and calls `onEditOpen`/`onDelete`.

3. **`components/Calculator.tsx`** (~176 lines out): the type toggle, display,
   keypad (`KEYS`) and memo input. It's presentational, taking its values and
   callbacks from `useCalculatorEntry`. Tests: a key click calls `onKey` with
   that key; the toggle calls `onTypeChange`; the memo input replaces the
   keypad when `showMemo` is set.

4. **`components/KebabMenu.tsx`** (~95 lines out): the `⋮` button and the menu.
   It takes `{ open, onToggle, onNavigate(path), onLogout }`. Tests: the button
   toggles the menu; an item calls `onNavigate` with its path; logout calls
   `onLogout`.

**Expected result:** `home.tsx` at about 250–300 lines (loader, action, shell,
wiring), and the `route-length` allowance for it at or near 0. If it's still a
little over, the last step moves the `<Suspense>`/`<Await>` block into
`HomeEntries.tsx` as a wrapper component.

### Key decisions

- **The hook doesn't call `submit`.** Keeping React Router out of it makes it
  testable without a router, and keeps the route as the place where requests
  are made. It also matches the edit flow, where `useEditEntryDialog` owns its
  fetcher but the route decides when it opens.
- **The loader and action stay in the route.** They're route concerns by
  definition. They're small (~80 lines), and moving them would only hide them.
- **No visual changes.** Styles move as they are; any `win95.ts` cleanup is
  separate work. Existing hex-color baseline entries move with their code. The
  ratchet lowers `home.tsx`'s count, but the new component files start with no
  allowance. So each move has to fix its hex colors, or the owner grows the
  baseline for the new file. `home.tsx` has 8:
  - step 2: 1 (`#cc4444`, over budget);
  - step 3: 4 (`#080808` twice, `#000066` and `#88aaff` for the `=` key);
  - step 4: 3 (`#000088` twice, `#cc6666`).

  Most need new named entries in `win95.ts` (`colors.danger`, `colors.screen`,
  `colors.accentKey`…). Adding them, with `win95.test.ts` updated, comes first
  in each step, keeping the exact values so nothing changes visually.

### Open question for the owner

- **`showKebab` is a separate boolean, not part of `dialogPhase`.** The lint
  plan's pending `dialogPhase` check is waiting on whether dropdowns count as
  dialogs. This refactor keeps `showKebab` as it is. If dropdowns do count, it
  joins the union in a later, separate change.

## Files affected

- `frontend/app/routes/home.tsx`: shrinks to orchestration
- `frontend/app/hooks/useCalculatorEntry.ts` + `.test.ts` (new)
- `frontend/app/components/HomeEntries.tsx` + `.test.tsx` (new)
- `frontend/app/components/Calculator.tsx` + `.test.tsx` (new)
- `frontend/app/components/KebabMenu.tsx` + `.test.tsx` (new)
- `lint/baseline.json`: lowered automatically by the pre-commit hook (never
  edited by hand)
- this plan

## Acceptance criteria

- `home.tsx` is 300 lines or fewer, or within a few lines of it with the
  reason recorded here, and its `route-length` baseline is lowered to match.
- `useCalculatorEntry` has tests covering every case listed in step 1, written
  before the move and passing against both the old and the new code.
- Each new component has at least one behaviour test.
- `npm test`, `npm run typecheck` and `npm run lint` pass after every commit.
- Manual check in `npm run dev` after each step:
  - add an expense, a credit, a negative result (both options) and a
    partial-cents result (both roundings);
  - edit and delete an entry;
  - kebab navigation and logout;
  - SSR first load shows the skeleton, then the entries.
- One commit per step; no behaviour changes.

## Results (2026-12-07)

| Step | Commits | `home.tsx` lines | `route-length` over 300 | `no-hex-color` in `home.tsx` |
|---|---|---|---|---|
| before | | 878 | 578 | 8 |
| 1 `useCalculatorEntry` | `e419a2d` | 758 | 458 | 8 |
| 2 `HomeEntries` | `040a901`, `403f8fe` | 526 | 226 | 7 |
| 3 `Calculator` | `a039655`, `789bcaa` | 370 | 70 | 3 |
| 4 `KebabMenu` | `731cb62`, `327800f` | **285** | **0** | **0** |

The pre-commit hook lowered both baselines on each commit. The fallback step
(moving `<Suspense>`/`<Await>`) wasn't needed.

- **Tests:**
  - `useCalculatorEntry`: 20 characterization tests;
  - `HomeEntries`: 7;
  - `Calculator`: 6;
  - `KebabMenu`: 4;
  - a palette check in `win95.test.ts`.

  Frontend total: 133. `npm test`, `typecheck`, `build` and `npm run lint` pass.
- **Palette:** `colors.danger`, `dangerMuted`, `screen`, `keyAccent` and
  `keyAccentText` (the same values as the literals they replace). The menu
  hover's `#000088` was already `colors.titleBar`.
- **Changes from the plan:**
  - Step 1 moved ~120 lines, not ~150: building the `FormData` stayed in the
    route's `onCommit`, as the plan's key decision says.
  - The kebab button and menu now render next to each other. Both are
    absolutely positioned with their own z-index, so nothing moves on screen.
  - CLAUDE.md "Calculator Input" now points at `hooks/useCalculatorEntry.ts`.
- **Found, kept as is (no behaviour changes in this refactor):**
  - **SAVE MEMO skips the partial-cents dialog.** It commits a result like
    1.234 unrounded, where `=` asks first. A test pins this, so a fix will
    show up as a deliberate test change.
  - The `#cc4444`, `#cc6666` and `#080808` literals elsewhere (`login.tsx`,
    `W95Dialog.tsx`, `EntryRow.tsx`, `EditEntryDialog.tsx`, `settings.tsx`,
    `root.tsx`, `$.tsx`, `SessionExpiredBoundary.tsx`) can now switch to the
    new palette names. Each switch lowers the `no-hex-color` baseline.
- **Not done:** the manual check in `npm run dev`. It needs a Google sign-in
  in a browser, so the owner has to do it.
