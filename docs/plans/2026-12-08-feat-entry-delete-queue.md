# Fix: DEL hides the row at once, and a double tap can't break the screen

Date: 2026-12-08
Status: **approved** (owner, 2026-12-08): hide the row, send once, show it
again if the delete fails. An earlier draft that put deletes on the save outbox
(retries, persistence, RETRY / KEEP) was turned down as too much for this bug.

## Problem statement

Tap DEL on a row twice in a row and the home screen is replaced by a
`404 Not Found` error.

1. DEL calls `useSubmit()`, a **navigation** submission to the home `action`
   with `intent=delete`. The action calls `DELETE /entries/{id}`.
2. The row stays on screen, selected with its DEL button showing, for the whole
   round trip plus the revalidation after it: 1.5–4.5 s on a phone.
3. A second tap sends a second `DELETE`. The row is already gone, so the backend
   answers `404`. `ApiClient` throws, the action doesn't catch it, and the
   ErrorBoundary replaces the screen. Any other failed delete does the same.

## Approach

- **Hide at once.** DEL adds the entry's id to a hidden set. The row leaves the
  list and the header total and pip bar drop right away. With no row, there's
  nothing to tap twice.
- **One request, no retries.** The browser `fetch`es a new resource route,
  `entries/delete`, with a 10 s timeout. Like `entries/create`, it always answers
  JSON and never throws, so a failure can't replace the screen.
- **Failure shows the row again.** Any failure (network, timeout, `5xx`, `4xx`)
  removes the id from the hidden set, and the row reappears. Nothing else is shown.
- **Already gone counts as done.** A backend `404` answers `{ ok: true }`: the
  entry is deleted, which is what was asked. (The backend keeps its `404`, so it
  never confirms another user's id exists. No backend change.)
- **Success** revalidates the loader once. The id stays hidden, so the row
  doesn't flash back before the fresh list arrives.
- **Lost session** (`401`): the row reappears and the loader is revalidated,
  whose `401` shows the login prompt, as today.
- Not persisted, not queued: reload mid-delete and the request is either done or
  not, and the list shows which. Edits are unchanged.

## Files affected

- `frontend/app/routes/entries.delete.ts` (new) + `entries.delete.test.ts`
- `frontend/app/routes.ts`
- `frontend/app/hooks/useDeleteEntry.ts` (new) + `useDeleteEntry.test.ts`
- `frontend/app/components/HomeEntries.tsx` + `HomeEntries.test.tsx` (`hiddenIds` prop)
- `frontend/app/routes/home.tsx` (DEL uses the hook; the action loses `intent=delete`)
- `docs/PLANNING.md` (ADR-015: note that deletes hide at once but aren't queued)

## Acceptance criteria

- [ ] Tapping DEL removes the row and updates the total at once.
- [ ] Tapping fast twice never shows an error screen.
- [ ] A delete that fails (offline, server error) brings the row back, with the
      screen intact.
- [ ] Deleting an entry already deleted elsewhere succeeds quietly.
- [x] `npm test`, `npm run typecheck` and `npm run lint` pass.
