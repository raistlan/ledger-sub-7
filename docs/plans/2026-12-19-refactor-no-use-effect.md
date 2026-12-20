# Refactor: no `useEffect` in the frontend, enforced by lint

Date: 2026-12-19
Status: **proposed** (for review in the draft PR)

## Problem statement

The frontend has nine `useEffect` calls in six files. Some copy state around
after a render (clearing a stale selection, "latest" refs), others start work
with a dependency list as the only guard. Each has a more direct form. Nothing
stops new ones from being added.

## Approach

A new ast-grep rule, `no-use-effect`, flags every use of the name `useEffect`
(import, alias, `React.useEffect`) in `frontend/`, tests included. No baseline
entries and no suppressions: every existing call is replaced.

| Where | Was | Now |
|---|---|---|
| `root.tsx` | effect publishes the browser's date on mount and when the tab becomes visible | `publishBrowserDate()` in `utils/localDate.ts`, started once when the root module loads in the browser |
| `HomeEntries` selection | effect clears a `selectedId` whose row is gone | a missing row can't show as selected; DEL clears the selection itself, so a row that returns after a failed delete isn't selected |
| `HomeEntries` scroll | effect on the row count | an end-of-list marker keyed by the row count; its ref callback scrolls the list when it mounts |
| `W95Dialog` Escape | effect adds a `document` listener | ref callback with a cleanup (React 19): listens while the overlay is in the page |
| `Calculator` memo | effect focuses the input | `autoFocus`; the input mounts when memo mode opens |
| `useDeleteEntry`, `useEntryOutbox` | effect keeps the latest `revalidate` in a ref | use `revalidate` directly: React Router memoizes it on the router |
| `useEntryOutbox` sender and pruning | two effects | part of the queue's `useSyncExternalStore` subscription |

**The outbox.** The subscription restarts when the server list changes, so the
sender must outlive a restart. `dispose()` becomes `stop()` with a matching
`start()`: a send in flight across a restart carries on, and `start()` re-arms
the backoff timer.

**The date.** `publishBrowserDate` takes a `now` function (like `createSender`)
and runs only in the browser. `no-server-today` used to allow `new Date()`
inside a `useEffect`. With the owner's approval that exemption is gone, and the
rule also flags `new Date(Date.now())`.

**Out of scope.** `useLayoutEffect` and `useInsertionEffect` are not used and
not banned.

## Files affected

- `lint/rules/no-use-effect.yml`, `lint/rule-tests/no-use-effect-test.yml` (new)
- `lint/rules/no-server-today.yml`, `lint/rule-tests/no-server-today-test.yml`
- `frontend/app/root.tsx`
- `frontend/app/utils/localDate.ts` and test
- `frontend/app/hooks/useLocalToday.ts` (comment)
- `frontend/app/components/HomeEntries.tsx` and test
- `frontend/app/components/Calculator.tsx`
- `frontend/app/components/W95Dialog.tsx`, `W95Dialog.test.tsx` (new)
- `frontend/app/hooks/useDeleteEntry.ts`
- `frontend/app/hooks/useEntryOutbox.ts` and test

## Acceptance criteria

- `npm run lint` passes with no new baseline entries and no suppression comments.
- `npm run lint:test`, `npm test`, `npm run typecheck` and `npm run build` pass.
- In a browser: the date cookie is set, the list starts at the bottom and
  follows new rows, MEMO focuses its input, Escape closes a dialog, an entry
  saves once, and a failed delete brings the row back unselected.
