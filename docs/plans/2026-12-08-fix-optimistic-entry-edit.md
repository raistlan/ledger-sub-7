# Fix: an edited entry shows its new values at once

Date: 2026-12-08
Status: **approved** (owner, 2026-12-08)

## Problem statement

Save an edit and the dialog closes, but the row keeps its old amount, type and
memo for a second or more before it changes. The header total and pip bar lag
the same way. It looks as if the save didn't take.

`useEditEntryDialog.save()` submits a `useFetcher` form to the home `action`,
which calls `PUT /entries/{id}`. The list only changes once that round trip
*and* the loader revalidation after it (`/auth/me`, `/budget`, `/entries`)
have both finished.

## Approach

Draw the edit from the fetcher's pending submission: the smallest fix, with no
new request path and no queue.

- While the fetcher isn't idle, `fetcher.formData` holds the submitted edit.
  React Router keeps it through the action **and** the revalidation after it,
  then clears it when the fresh loader data arrives. So the overlay is there
  from the tap to the moment the server's list replaces it, and it doesn't flash.
- A pure util, `applyPendingEdit(entries, edit)`, returns the list with that one
  entry's `amount`, `type` and `memo` replaced (same id, same position). With no
  pending edit, it returns the same array.
- `useEditEntryDialog` exposes `pendingEdit` (parsed from `fetcher.formData`,
  or `null`). `home.tsx` passes `applyPendingEdit(entries, editDialog.pendingEdit)`
  to `HomeEntriesSection`, so the row, the total and the pip bar all update.
- **Failure:** if the action returns `{ ok: false }`, the fetcher goes idle, the
  overlay drops, and the row shows its old values again. A backend error that
  makes `ApiClient` throw still reaches the ErrorBoundary, as today; that is
  out of scope here.
- Only one edit is in flight at a time in practice. If a second edit starts before
  the first settles, the fetcher shows the latest one, which is what the user
  last saved.

## Files affected

- `frontend/app/utils/pendingEdit.ts` (new): `parsePendingEdit(formData)`, `applyPendingEdit(entries, edit)`
- `frontend/app/utils/pendingEdit.test.ts` (new)
- `frontend/app/hooks/useEditEntryDialog.ts`: expose `pendingEdit`
- `frontend/app/hooks/useEditEntryDialog.test.ts`: cover `pendingEdit`
- `frontend/app/routes/home.tsx`: apply the pending edit to the awaited entries

## Acceptance criteria

- After SAVE in the edit dialog, the row, total and pip bar show the new values
  on the next render, before any network response.
- When the revalidated list arrives, nothing visibly changes.
- If the action returns `{ ok: false }`, the row shows its old values again.
- New tests for the util and the hook; `npm test` and `npm run typecheck` pass.
