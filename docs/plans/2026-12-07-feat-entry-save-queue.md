# Feature: queue entry saves so a slow connection never blocks the keypad

Date: 2026-12-07
Status: **approved: Option 3** (owner, 2026-12-08). Built in PR #6. Option 1 was
prototyped in PR #5 for comparison and not taken.

Owner decisions (2026-12-07 / 08):
- **Option 3**, the persisted outbox, chosen over Option 1 after the measurements.
- Phone is a Pixel (Android). **No service worker**: Option 4 is out.
- Pending and failed entries count toward the header total.
- A save the server rejects (`4xx`) is **ejected** from the list, not kept as `ERR`.
- The unsent count goes in the status bar's `READY` box, not the header line.
  The status bar is desktop-only, so on mobile the `ERR` rows are the only
  signal. That's accepted (2026-12-08).
- No tombstones for cross-device deletes for now (2026-12-08): too rare to be
  worth a migration. If it happens, the entry is deleted again.

## Problem statement

On a phone with a weak connection, you can't enter a new record until the last
one has saved. You type an amount, press `=`, and the keypad goes dead until the
server answers. A save that fails does worse: it loses the entry.

How it works today (`routes/home.tsx`, `hooks/useCalculatorEntry.ts`):

1. `onCommit` calls `useSubmit()`. That is a **navigation** submission to the
   home route's `action`.
2. `isSubmitting = navigation.state !== "idle"`. While it's true,
   `handleKey` and `commitEntry` both return early, so the keypad is locked.
3. The lock lasts for the whole round trip: phone → `l7-frontend` (action) →
   `l7-backend` `POST /entries` → Neon, then the **revalidation** that follows
   every action (`/auth/me` and `/budget` are awaited, and `/entries` streams in).
   That's two round trips from the phone, and each one has two server hops behind
   it. On a poor connection that's several seconds. A Cloud Run cold start
   adds more.
4. On failure, `ApiClient.request` throws a `Response`. The action doesn't
   catch it, so a non-401 error goes to the root ErrorBoundary and replaces the
   whole screen. The calculator was cleared at commit, so **the entry is lost**.
   A network drop between the phone and `l7-frontend` ends the same way.
5. `POST /entries` isn't idempotent: the server always generates the id. If a
   request reaches the server but its response is lost, sending it again creates a
   **duplicate**. Any retry design has to fix this first.

ADR-003 (online-only v1) named this as the thing to revisit "if it becomes a
pain point", and ADR-013 already sketches the outcome: "Queue entries locally
when offline. Show clear visual indicator when entries are pending sync."

## Goals

- When saves go through, the UX stays as it is. The keypad never locks, and a
  new entry shows in the list and the header total right away.
- A save that fails is never lost. It stays visible, and you can retry it or
  discard it.
- Any failure UI reuses what the app already has: the raised-border tag (like
  `CR`), the selected-row buttons (like `EDIT` / `DEL`), the `colors` from
  `utils/win95.ts`. No toasts, no spinners, no new visual language.

Out of scope: queuing **edits and deletes**. They're rarer, and they need
conflict rules. This plan covers creates only. Edit and delete keep their current
behaviour.

## Shared foundation (every option needs this)

**Idempotent create.** The client generates the entry's UUID
(`crypto.randomUUID()`) when the entry is committed, and sends it as an
optional `id` on `POST /entries`.

- `Entry.id` is already a UUID primary key with a server default, so an
  explicit id needs **no migration**.
- The insert uses `INSERT … ON CONFLICT (id) DO NOTHING`. Then it reads the row
  back. If the row belongs to the caller, it returns it with `200`: the request
  was a replay and is safe. If it belongs to another user, it returns `409`. It
  never confirms that someone else's row exists.
- Without an `id`, the endpoint behaves exactly as it does today.

A client-side id also gives the optimistic row a stable React key and the same
id the server will hold, so when the real row arrives nothing flickers.

**Errors come back as values, not exceptions.** A save that fails has to stay
on the home screen. The action can't throw on it the way the other intents do.

## Options

### Option 1: one `useFetcher` per entry, sent in parallel

Each commit uses `useFetcher({ key: id })` instead of `useSubmit`. The keypad
lock goes away, because `isSubmitting` no longer tracks creates.
`useFetchers()` provides the in-flight rows from their `formData`, and they
render as optimistic rows. The action catches failures and returns
`{ ok: false, error }`. A failed fetcher's data marks its row as failed, with
**RETRY** / **DEL**.

- **Smallest change.** No storage and no new route. React Router does the
  bookkeeping.
- **Order can come out wrong.** Parallel requests can arrive out of order, and
  rows on the same day sort by server `created_at`. Five fast entries could land
  shuffled.
- **Every save triggers a full revalidation** (3 backend GETs). Five saves
  means 5 POSTs and up to 5 revalidations, all competing on a weak link. React
  Router drops stale revalidations, but the requests are still sent.
- **No timeout.** A fetcher on a stalled connection hangs with no limit. It's
  neither saved nor failed, so the retry option never appears.
- A network error on the phone's side (a `TypeError` from fetch) goes to the
  route's ErrorBoundary, not to the fetcher's data, so the screen is lost again.
  This can be worked around, but it fights the framework.
- **Lost if the app is killed.** Phones close a backgrounded PWA freely.

### Option 2: in-memory outbox, sent one at a time

A `useEntryOutbox` hook keeps an ordered queue of `{ id, entry, status,
attempts, lastError }`. A commit appends to the queue and returns at once. A
drain loop sends the head of the queue with plain `fetch()` to a new **resource
route** (`routes/entries.create.ts`, action only, always returns JSON). It uses
`AbortSignal.timeout(...)`, so a stalled request becomes a failure the user can
act on. After a success it moves to the next entry. A failure is retried
automatically with backoff (for example 2 s, 5 s, 15 s), then marked `failed`
for a manual retry. The queue revalidates once, when it's empty.

- **Order is kept.** Requests go out in commit order, so `created_at` order
  matches.
- **Much less traffic.** N saves cost N POSTs and **one** revalidation, against
  about 4N backend calls today.
- **Full control over failure**: timeouts, backoff, telling a network error
  from a `4xx`. A `400` is never retried automatically. A `401` stops the drain
  and the login prompt appears.
- The resource route keeps the browser talking only to `l7-frontend`. It reuses
  `ApiClient` (cookie and CSRF forwarding), so auth works as it does today.
- **Lost if the app is killed**, as with Option 1.

### Option 3: Option 2 with the outbox saved in `localStorage` (recommended)

Same as Option 2, plus the queue is written to `localStorage` on every
change and read back on load. That costs about 40 lines in a pure
`utils/outbox.ts`. Entries that were still pending or failed when the app was
killed come back on the next visit and start draining.

- Everything in Option 2, and the entries **survive the app being killed, a
  reload and a logout/login**. The last one matters: today a session that
  expires mid-save loses the entry. Here the save finishes after you log in
  again.
- `localStorage` and not IndexedDB: the queue is a few small JSON records, and
  `localStorage` is synchronous and simple to test in Jest. If the queue ever
  grows past a few hundred KB, that decision is worth revisiting.
- The saved queue is tied to the user id. A different user logging in on the
  same device never sees or sends someone else's queue.
- The `date` is captured at commit time and kept. An entry queued at 23:58 on
  Sunday and sent on Monday still lands in last week.

### Option 4: service worker + Background Sync (rejected for now)

A service worker intercepts the POST, stores it in IndexedDB, and replays it
through the Background Sync API, even after the app is closed.

- **No Background Sync on iOS Safari** (it's Chromium only). On an iPhone this
  turns back into Option 3 with a lot more machinery.
- There's no service worker in the app today (`public/` holds only the manifest).
  Adding one means caching rules, update and versioning policy, and debugging
  SSR + single-fetch requests through a worker. That's a project of its own.
- The only extra it gives over Option 3 is sending while the app is closed.
  For "I'm standing at the register", the app is open.

Worth revisiting if a service worker gets added for offline static assets
(ADR-013's caching plan). Option 3's queue format could carry over.

### Orthogonal: let the browser call `l7-backend` directly

This would remove one hop from each request. CORS is already set up for the
frontend origin. But the auth cookie and CSRF token live on the frontend's domain,
and SSR needs the server-side client anyway. It's a separate, bigger change.
Not part of this plan.

## Expected performance

Written before the prototypes. The measured numbers are in **Measurements** below.

These are estimates from the request path, not measurements. The acceptance
criteria include measuring them. "RT" is one phone ↔ `l7-frontend` round trip
on the bad connection, including the backend hop behind it.

| | Today | Opt 1 | Opt 2 | Opt 3 | Opt 4 |
|---|---|---|---|---|---|
| Keypad locked after `=` | ~2 RT (POST + revalidate) | 0 | 0 | 0 | 0 |
| Backend calls for 5 quick entries | ~20 | ~20 (some cancelled) | 5 + 3 | 5 + 3 | 5 + 3 |
| Time until all 5 are saved | 5 × 2 RT (you wait between each) | ~1–2 RT, competing | ~5 RT + 1 | ~5 RT + 1 | ~5 RT + 1 |
| Order kept within a day | yes | **no** | yes | yes | yes |
| Request stalls with no end | screen hangs | row hangs | timeout → retry | timeout → retry | browser decides |
| Failed save | screen replaced, entry lost | RETRY row* | RETRY row | RETRY row | auto, invisible |
| App killed mid-save | lost | lost | lost | **kept** | kept (Android only) |
| Duplicate on replay | possible | no (with id) | no | no | no |
| Rough size | — | S | M | M (+~40 lines) | L |

\* Only for errors the action catches. A network drop on the phone's side still
goes to the ErrorBoundary unless it's worked around.

Option 1 finishes the "time until all saved" row soonest on a good connection,
because the requests overlap. On a lossy connection, parallel requests fight for
the same bandwidth and gain little. They also cost ordering and about 4× the
traffic.

## Measurements (2026-12-07)

Prototypes: worktrees `poc-opt1` and `poc-opt3` (uncommitted, branches
`poc/save-queue-opt1` and `poc/save-queue-opt3`), each with the idempotent-create
backend change. The baseline is `main` at d2933f1, unchanged.

**Setup.** Production builds (`react-router-serve`), one FastAPI backend on a
throwaway `l7_bench` database in the PostgreSQL 18 test container, headless
Chromium at Pixel size (412×915).
- Phone link: a TCP proxy between the browser and the frontend that adds a
  one-way delay **both ways** (including connection setup) and caps bandwidth,
  using Chrome DevTools' presets: Fast 3G = 562 ms RTT, ~1.4 Mbps; Slow 3G =
  2000 ms RTT, ~400 kbps. Chrome's own throttling was tried first and rejected:
  it delays only the reply, so requests reach the server at once, and that made
  parallel sends look unrealistically fast.
- Server hops: a proxy in front of the backend adds 60 ms per call (in place of
  Cloud Run → Cloud Run → Neon) and counts the calls.
- No cold starts. Those would add the same delay to today's build and to both
  prototypes.
- The harness clicks a key, then polls until the display shows it (its own
  overhead is about 70–100 ms per key). A key the app ignores is clicked again.

Scripts: `bench.mjs`, `proxy.mjs`, `linkproxy.mjs`. They lived in a session
scratchpad that has since been cleared, so rebuilding them means following the
setup above.

### Burst: 5 records back to back (median of 3 runs)

| | Today | Opt 1 | Opt 3 |
|---|---|---|---|
| **Fast 3G**: wait after `=` before the next key works | **1.55 s** | ~0.08 s (harness) | ~0.08 s (harness) |
| time to enter all 5 | 6.1 s | 0.37 s | 0.36 s |
| all 5 saved on the server | 6.6 s | 0.86 s | 3.3 s |
| list settled (no `···`) | 7.5 s | 1.5 s | 4.2 s |
| **Slow 3G**: wait after `=` before the next key works | **4.47 s** | ~0.08 s | ~0.08 s |
| time to enter all 5 | 17.8 s | 0.34 s | 0.35 s |
| all 5 saved on the server | 18.9 s | 1.5 s | 9.8 s |
| list settled (no `···`) | 22.1 s | 4.4 s ¹ | 13.0 s |
| Saved in the order entered (6 runs) | 6 / 6 | **5 / 6** | 6 / 6 |
| Requests from the phone | 10 | 10 | 6 |
| Backend calls | 23 | 14–23 | 11 |

¹ In 1 of 3 Slow 3G runs, a row never left `···` within 180 s.

In option 3, all five rows show in the list and the total right away. "Saved"
is when the server has them, and the user doesn't wait for it. Option 3 is slower to
get there because it sends one at a time (~2 s per entry on Slow 3G). In one
Slow 3G run, a request passed the 10 s timeout and was resent: 6 POSTs, still 5
rows, so the idempotent create caught a would-be duplicate.

### Faults

| Scenario | Today | Opt 1 | Opt 3 |
|---|---|---|---|
| **Signal drops** (offline, enter 3, back online) | 1 accepted, then the **error screen**. 0 saved | the same: **error screen**, 0 saved ² | 3 accepted, shown as pending → `ERR` after ~7 s; RETRY ×3 → **3 saved, in order** |
| **Dead spot** (connection hangs 25 s, then recovers) | keypad locked: **only 1 of 3 entered**; it saved after | 3 entered, 3 saved, but **in reverse order** (3, 2, 1) | 3 entered, 3 saved, in order, no manual action |
| **App killed** mid-save (Slow 3G, 3 entered) | 2 of 3 saved, **1 lost** | 2 of 3 saved, **1 lost** | **3 of 3** saved on reopen |
| **Lost reply** (server saves, reply never arrives) | **error screen**, though the entry was saved (the user would likely re-enter it → duplicate) | no error. The revalidation shows the saved row | resent automatically, 1 row, no duplicate |
| **Two tabs**, 3 entries in one | 3 POSTs | 3 POSTs | 3 POSTs (one sender; Web Lock) |

² When the phone can't reach `l7-frontend` at all, React Router sends the
fetcher's network error to the route's ErrorBoundary, so the action never gets
to return `{ ok: false }`. Fixing that needs a `clientAction` wrapper with its
own try/catch and timeout. By then Option 1 has rebuilt most of Option 3 and
still lacks ordering and persistence.

### Reading the numbers

- Both prototypes fix the main complaint: the keypad never waits. Today you
  wait **1.5 s per entry on Fast 3G and 4.5 s on Slow 3G**.
- Option 1 gets entries to the server fastest, because they overlap. But it
  reordered entries in 2 of 7 runs where order could differ, lost the screen
  when the signal dropped, and lost entries when the app was killed. Those are
  the cases this feature exists for.
- Option 3 did everything right in every fault scenario. Its cost is
  time-to-server on a slow link (9.8 s for 5 entries on Slow 3G), which the user
  doesn't see. If that matters, a **batch endpoint** (`POST /entries/batch`,
  inserting in the order given) would send everything that's due in one request,
  bringing the 5-entry burst to about one round trip. That's a follow-up, not part
  of this plan.
- One tweak to make in the real build: when the browser fires `online`, also
  re-queue entries marked `failed`. The dropout run needed 3 manual RETRY taps
  only because the connection came back after the retries had run out.

## Recommended approach: Option 3

### UI: how pending and failed rows look

They're built from parts the app already uses, and nothing changes when saves
go through:

- **Pending** (queued or in flight): a normal `EntryRow`, with the date slot
  showing `···` in `colors.textDim` in place of the day label. No dimming of
  the amount, so a fast save looks just like today.
- **Failed**: a raised-border tag `ERR` before the amount, styled like the
  `CR` tag but in `colors.danger`. Tap the row to select it, the same way as
  any other row. The selected buttons are **RETRY** and **DEL** in place of
  EDIT and DEL. DEL drops the row from the queue. It sends nothing.
- **Header**: pending and failed entries **count toward the total and the pip
  bar**, because the money was spent.
- **Status bar**: when failures exist, the `READY` box reads `N UNSENT` in
  `colors.danger`, and goes back to `READY` when they're gone. **Caveat:** the
  status bar is `desktop-chrome`, hidden below 1024 px, so on the phone the
  count isn't shown at all. On mobile the `ERR` rows are the only signal.
  Accepted by the owner: desktop-only is fine.
- No new dialog. If one is ever needed, it goes into the `dialogPhase` union.

### Data flow

```
= / SAVE MEMO → useCalculatorEntry.commitEntry
             → outbox.enqueue({ id: randomUUID(), amount, type, memo, date })
             → keypad clears at once (no isSubmitting gate)
useEntryOutbox drain (one at a time, in order):
   fetch POST /entries/create (resource route) with timeout
     200 → drop from queue → when queue empty: revalidate()
     network error / timeout / 5xx → backoff, retry ×3 → status "failed"
     4xx → ejected from the queue (the server rejected it; retrying can't help)
     401 → stop draining; queue stays saved; show the login prompt
HomeEntriesSection renders server entries ∪ outbox entries (deduped by id)
```

The home route's `shouldRevalidate` skips the revalidation after each action
while creates are draining. The outbox calls `useRevalidator().revalidate()`
once, when the queue is empty.

### Build order (Rule 4, back to front; one commit per step)

1. **Backend**: `EntryCreate.id: uuid.UUID | None`, the idempotent insert,
   and tests in `backend/tests/test_entries.py`: create with id; replay returns
   the same row and the count stays 1; another user's id → 409; no id → today's
   behaviour.
2. **Frontend API**: the resource route `routes/entries.create.ts`, registered
   in `routes.ts`. It calls `ApiClient.post` and always returns
   `{ data } | { error: { status, message } }`. It never throws, except on 401,
   which it reports as a status. Tests for the result mapping.
3. **`utils/outbox.ts`**: pure queue operations (`enqueue`, `markSending`,
   `markFailed`, `remove`, `retry`, `nextToSend`, `backoffMs`), plus
   `load` / `save` tied to the user id. Tests first.
4. **`hooks/useEntryOutbox.ts`**: the drain loop, timeout, backoff, 401 stop,
   revalidate when empty, and `localStorage` sync. Tests use a mocked `fetch`
   and fake timers. The network is the boundary here, not the database.
5. **`useCalculatorEntry`**: no change after all. Its `isSubmitting` gate only
   tracks navigations, and new entries no longer navigate: only delete and
   logout do. So the gate never holds up a new entry.
6. **`HomeEntries` / `EntryRow`**: merge the outbox rows in, the
   `···` / `ERR` states, RETRY, and `N UNSENT` in the status bar's `READY` box
   (`root.tsx`). Behaviour tests.
7. **`routes/home.tsx`**: wire the outbox in, and remove the `create` intent
   from the action. No `shouldRevalidate` is needed: the outbox sends with a
   plain `fetch`, which doesn't trigger React Router's revalidation, and
   revalidates once itself when the queue settles. The route stays under the
   `route-length` lint limit.
8. **Docs**: in `docs/PLANNING.md`, add ADR-015 "Queued entry creation",
   which narrows ADR-003 to edits and deletes, and update ADR-013's offline
   section.

## Same account on two devices (or two tabs)

- **Creates from both devices never conflict.** Each device has its own queue
  (`localStorage` is per browser), and every entry has its own client UUID.
  Both sets save. Each device sees the other's entries on its next
  revalidation, as today: there's no live sync, and this plan doesn't add one.
- **An entry deleted on one device can come back if the other replays it.** The
  phone saves an entry, but the reply is lost, so it stays queued. You delete
  the entry on desktop. The phone retries: the row is gone, so `ON CONFLICT`
  finds nothing and the insert **resurrects it**. With a persisted queue, the
  retry can come a day later.
  **Not fixing for now** (owner, 2026-12-08: too rare). It needs a lost reply
  *and* a delete on another device before the resend. If it shows up in
  practice, the fix is a `deleted_entry_ids (id, user_id, deleted_at)` tombstone table
  (one migration). `DELETE` writes to it. A create whose id is in the table
  returns `410 Gone`, which the outbox treats like a rejection and ejects.
  Tombstones older than, say, 30 days can be pruned. Edits are already safe: a
  replay hits `DO NOTHING` and never overwrites an edit.
- **Two tabs in one browser** share one `localStorage` queue. Only the tab
  holding a Web Lock (`navigator.locks`, `l7-outbox`) sends. The others update
  from the `storage` event. Retries are idempotent, so a missed lock would cost
  traffic, not duplicates. The Option 3 prototype does this.
- **Different users on one device**: the queue key includes the user id, so a
  different login never sees or sends someone else's queue.

## Files affected (Option 3)

- `backend/app/routers/entries.py`
- `backend/tests/test_entries.py`
- `frontend/app/root.tsx` (`READY` → `N UNSENT`)
- `frontend/app/routes.ts`
- `frontend/app/routes/entries.create.ts` (new) + `.test.ts`
- `frontend/app/utils/outbox.ts` (new) + `outbox.test.ts` (the queue types live here)
- `frontend/app/hooks/useEntryOutbox.ts` (new) + `useEntryOutbox.test.ts`
- `frontend/app/components/HomeEntries.tsx` + `HomeEntries.test.tsx` (also covers `EntryRow`'s new states)
- `frontend/app/components/EntryRow.tsx`
- `frontend/app/routes/home.tsx`
- `docs/PLANNING.md` (ADR-015)

## Acceptance criteria

- [x] `POST /entries` with a client `id` is idempotent: replaying it returns the
      same row, and a duplicate is never created. Another user's id → 409.
      `scripts/infra-test.sh` passes.
- [ ] On Slow 3G (two-way link proxy), you can enter 5 records back to
      back. The keypad never locks, all 5 show in the list and the total right
      away, and they save in the order entered.
- [ ] With the network set to Offline, entries show as pending, then `ERR`
      once retries run out. Back online, RETRY saves each one exactly once.
- [ ] Kill or reload the app with entries pending: they reappear and save.
- [ ] A 401 during a drain keeps the queue. After logging in again, it drains.
- [ ] With a normal connection, nothing looks different from today, apart from
      a brief `···` in place of the day label.
- [x] Before and after numbers measured and recorded (see Measurements). The
      unchecked items above passed in the benchmark against the prototype.
      They're left for the owner to check in the browser on the final build.
- [x] `npm test`, `npm run typecheck` and `npm run lint` pass.

## Open questions for the owner

None.
