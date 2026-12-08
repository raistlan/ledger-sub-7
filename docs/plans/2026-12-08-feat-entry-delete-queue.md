# Feature: queue entry deletes the way saves are queued

Date: 2026-12-08
Status: **draft, awaiting owner approval**

## Problem statement

Tap DEL on a row twice in a row and the home screen is replaced by a
`404 Not Found` error.

How it works today (`routes/home.tsx`):

1. DEL calls `useSubmit()`, a **navigation** submission to the home `action`
   with `intent=delete`. The action calls `DELETE /entries/{id}`.
2. The row stays on screen, and stays selected with its DEL button showing,
   for the whole round trip plus the revalidation that follows. On a phone
   that's 1.5–4.5 s (the same figures as the save-queue measurements).
3. A second tap sends a second `DELETE`. The first one already removed the row,
   so the backend answers `404`. `ApiClient` throws the `Response`, the action
   doesn't catch it, and the ErrorBoundary replaces the screen.
4. The same failure path means any network error on a delete loses the screen.

ADR-015 queued creates and left edits and deletes online-only. This plan moves
deletes onto the same outbox. Edits stay online-only.

## Approach

Deletes become outbox items next to creates, in the same `localStorage` queue,
sent by the same sender, in commit order.

- **The row disappears at once** when DEL is tapped, and the header total and
  pip bar drop with it. There's no second DEL to tap. This is the actual fix
  for the double tap.
- **A delete is idempotent.** A new resource route `entries/delete` answers
  `{ ok: true }` when the backend says `404`: the entry is already gone, which
  is what was asked for. This also covers a resend after a lost reply, a delete
  from another device, and a stale list. The backend keeps its `404` (it must
  not confirm that another user's id exists), so **no backend change**.
- **Same failure rules as creates**: 10 s timeout, backoff 2 s then 5 s, then
  `failed`. `online` retries failed items. `401` stops sending and keeps the
  queue for after login. Any other `4xx` ejects the delete (the row comes back
  on the next revalidation, since it wasn't deleted).
- **One queue, in order.** A delete queued after a create goes after it. A
  failed create's DEL still just discards it locally, and pending creates still
  can't be selected, so a delete never targets an entry the server hasn't got.
- **Revalidation**: the sender already revalidates once when the queue settles
  after a save. A finished delete counts the same way.
- **Stored queues stay readable.** Items saved before this change have no `op`
  field. `parseStored` reads them as creates.

### Queue shape

```ts
type OutboxOp = "create" | "delete";
interface OutboxItem { op: OutboxOp; entry: Entry; status; attempts; nextAttemptAt }
```

A delete keeps the whole entry, not just its id, so the row can be shown again
if the delete fails. `enqueue` takes the op. The pure operations don't change.
`pruneSaved` drops a saved create once the server list **has** the id, and a
saved delete once the server list **doesn't**.

### UI

- **Pending delete**: the row is hidden. Nothing else shows (a fast delete
  looks like today, only sooner).
- **Failed delete**: the row comes back with the `ERR` tag, like a failed save,
  and counts toward `N UNSENT`. Selecting it shows **RETRY** and **KEEP**.
  RETRY sends the delete again. KEEP drops the delete from the queue, so the
  row stays. *(Decision for the owner, see below.)*
- While the delete is failed, the row does **not** count toward the header
  total: you asked for it to be gone.

### Data flow

```
DEL (server row) → outbox.add("delete", entry) → row hidden, total drops
sender (in queue order with creates):
   fetch POST /entries/delete { id } with timeout
     ok (200 or backend 404)    → mark saved → revalidate when queue settles
     5xx / network / timeout    → backoff, retry ×3 → failed (ERR row)
     401                        → stop; keep queue; login prompt
     other 4xx                  → eject
HomeEntriesSection: server entries − pending/saved deletes, failed deletes shown as ERR
```

## Build order (Rule 4; one commit each, tests first)

1. `routes/entries.delete.ts` + test, registered in `routes.ts`: `404` → ok.
2. `utils/outbox.ts` + test: `op` field, `enqueue(q, op, entry)`,
   `pruneSaved` for both ops, `parseStored` defaults `op` to `create`.
3. `hooks/useEntryOutbox.ts` + test: send by op (`postEntry` / `deleteEntry`),
   `remove(entry)` adds a delete, `keep(id)`, `toUnsaved` carries the op.
4. `components/HomeEntries.tsx` (+ `EntryRow.tsx`) + test: hide pending deletes,
   show failed ones as `ERR` with RETRY / KEEP, totals exclude them.
5. `routes/home.tsx`: DEL goes to the outbox; remove the `delete` intent from
   the action.
6. `docs/PLANNING.md`: ADR-015 covers deletes; ADR-003 narrowed to edits.

## Files affected

- `frontend/app/routes/entries.delete.ts` (new) + `entries.delete.test.ts`
- `frontend/app/routes.ts`
- `frontend/app/utils/outbox.ts` + `outbox.test.ts`
- `frontend/app/hooks/useEntryOutbox.ts` + `useEntryOutbox.test.ts`
- `frontend/app/components/HomeEntries.tsx` + `HomeEntries.test.tsx`
- `frontend/app/components/EntryRow.tsx`
- `frontend/app/routes/home.tsx`
- `docs/PLANNING.md`

## Acceptance criteria

- [ ] Tapping DEL removes the row and updates the total at once. Tapping fast
      twice (or on two rows) never shows an error screen.
- [ ] Deleting an entry already deleted elsewhere succeeds quietly.
- [ ] Offline: the delete shows `ERR` after retries. Back online, it finishes
      by itself. KEEP brings the row back for good.
- [ ] Reload with a delete pending: the row stays hidden and the delete is sent.
- [ ] A queue stored before this change still loads and sends its creates.
- [ ] `npm test`, `npm run typecheck` and `npm run lint` pass.

## Open questions for the owner

1. **Failed delete UI**: bring the row back as `ERR` with **RETRY / KEEP**
   (recommended, since on mobile the `ERR` row is the only signal), or keep the
   row hidden and rely on automatic retries plus `N UNSENT` (desktop-only)?
