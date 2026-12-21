import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useRevalidator } from "react-router";
import type { Entry } from "~/types/api";
import type { UnsavedEntry } from "~/components/HomeEntries";
import {
  enqueue,
  markAttemptFailed,
  markSaved,
  markSending,
  nextDue,
  nextWakeAt,
  parseStored,
  pruneSaved,
  remove,
  requeue,
  retry,
  retryFailed,
  unsentCount,
  type OutboxItem,
} from "~/utils/outbox";

// New entries go into a queue kept in localStorage (per user) and are sent one
// at a time, in order, to the entries/create resource route. The loader is
// revalidated once, when the queue settles.

// ── Store ────────────────────────────────────────────────────────────────────

const EMPTY: OutboxItem[] = [];

export interface OutboxStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function createOutboxStore(storage: OutboxStorage | null) {
  let userId: string | null = null;
  let queue: OutboxItem[] = EMPTY;
  const listeners = new Set<() => void>();
  const key = () => `l7.outbox.${userId}`;
  const emit = () => listeners.forEach((l) => l());

  const store = {
    /** This user's queue. Switching user reads that user's queue from storage. */
    get(forUser: string): OutboxItem[] {
      if (forUser !== userId) {
        userId = forUser;
        queue = parseStored(storage?.getItem(key()) ?? null);
      }
      return queue;
    },
    /** The current user's queue (empty before any user). */
    current: () => queue,
    change(f: (q: OutboxItem[]) => OutboxItem[]) {
      if (userId === null) return;
      const next = f(queue);
      if (next === queue) return;
      queue = next;
      storage?.setItem(key(), JSON.stringify(queue));
      emit();
    },
    /** Another tab wrote the queue: take its copy. */
    reloadIfMine(changedKey: string | null) {
      if (userId === null || changedKey !== key()) return;
      queue = parseStored(storage?.getItem(key()) ?? null);
      emit();
    },
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
  return store;
}

export type OutboxStore = ReturnType<typeof createOutboxStore>;

export const outboxStore = createOutboxStore(
  typeof localStorage === "undefined" ? null : localStorage,
);

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => outboxStore.reloadIfMine(e.key));
}

// ── Sender ───────────────────────────────────────────────────────────────────

/** What the entries/create resource route answers. */
export type SendResult = { ok: true } | { ok: false; retry?: boolean; auth?: boolean };

const SEND_TIMEOUT_MS = 10_000;

export async function postEntry(entry: Entry): Promise<SendResult> {
  try {
    const res = await fetch("/entries/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, retry: true };
    return (await res.json()) as SendResult;
  } catch {
    return { ok: false, retry: true }; // offline, timeout, connection reset
  }
}

/** Run f holding the cross-tab lock; skip if another tab is already sending. */
export async function withTabLock(f: () => Promise<void>): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    await navigator.locks.request("l7-outbox", { ifAvailable: true }, async (lock) => {
      if (lock) await f();
    });
  } else {
    await f();
  }
}

export function createSender({
  store,
  send,
  now,
  lock,
  onSettled,
  onAuthLost,
}: {
  store: OutboxStore;
  send: (entry: Entry) => Promise<SendResult>;
  now: () => number;
  lock: (f: () => Promise<void>) => Promise<void>;
  /** The queue has nothing left to send and something was saved since the last call. */
  onSettled: () => void;
  onAuthLost: () => void;
}) {
  let draining = false;
  let authLost = false;
  let savedSinceSettle = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  async function sendDue() {
    let item: OutboxItem | null;
    while (!authLost && !stopped && (item = nextDue(store.current(), now()))) {
      const id = item.entry.id;
      store.change((q) => markSending(q, id));
      const result = await send(item.entry);
      if (!store.current().some((i) => i.entry.id === id)) continue; // discarded meanwhile
      if (result.ok) {
        store.change((q) => markSaved(q, id));
        savedSinceSettle = true;
      } else if (result.auth) {
        authLost = true;
        store.change((q) => requeue(q, id));
      } else if (result.retry) {
        store.change((q) => markAttemptFailed(q, id, now()));
      } else {
        store.change((q) => remove(q, id)); // rejected by the server: eject
      }
    }
  }

  async function drain(): Promise<void> {
    if (draining || authLost || stopped) return;
    draining = true;
    try {
      await lock(sendDue);
    } finally {
      draining = false;
    }
    if (stopped) return;
    if (authLost) return onAuthLost();
    const wakeAt = nextWakeAt(store.current());
    if (wakeAt !== null) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(drain, Math.max(0, wakeAt - now()));
    } else if (savedSinceSettle) {
      savedSinceSettle = false;
      onSettled();
    }
  }

  return {
    drain,
    /** The connection is back: failed items get a fresh set of attempts. */
    online() {
      store.change(retryFailed);
      return drain();
    },
    /** Send what is due. Also undoes stop(): a send still in flight carries on. */
    start() {
      stopped = false;
      return drain();
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}

// ── Hooks ────────────────────────────────────────────────────────────────────

export function useEntryOutbox(userId: string, serverEntries: Promise<Entry[]>) {
  const { revalidate } = useRevalidator(); // stable: React Router memoizes it

  // The sender outlives a resubscribe, so a new server list doesn't interrupt a
  // send. It reads the current user's queue from the store.
  const sender = useMemo(
    () =>
      createSender({
        store: outboxStore,
        send: postEntry,
        now: Date.now,
        lock: withTabLock,
        onSettled: revalidate,
        onAuthLost: revalidate, // the loader's 401 shows the login prompt
      }),
    [revalidate],
  );

  // While the queue is on screen it is sent, and saved rows leave it once the
  // server list has them.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const unsubscribe = outboxStore.subscribe(() => {
        onChange();
        if (nextDue(outboxStore.current(), Date.now())) void sender.drain();
      });
      const online = () => sender.online();
      window.addEventListener("online", online);
      void sender.start(); // a queue left from an earlier visit

      let live = true;
      serverEntries
        .then((entries) => {
          if (live) outboxStore.change((q) => pruneSaved(q, new Set(entries.map((e) => e.id))));
        })
        .catch(() => {});

      return () => {
        live = false;
        unsubscribe();
        window.removeEventListener("online", online);
        sender.stop();
      };
    },
    [sender, serverEntries],
  );

  const queue = useSyncExternalStore(
    subscribe,
    () => outboxStore.get(userId),
    () => EMPTY,
  );

  return {
    queue,
    add: (entry: Entry) => outboxStore.change((q) => enqueue(q, entry)),
    retry: (id: string) => outboxStore.change((q) => retry(q, id)),
    discard: (id: string) => outboxStore.change((q) => remove(q, id)),
  };
}

/** Queue items as rows for the entry list: everything not yet confirmed is pending, unless it failed. */
export function toUnsaved(queue: OutboxItem[]): UnsavedEntry[] {
  return queue.map((i) => ({ entry: i.entry, status: i.status === "failed" ? "failed" : "pending" }));
}

/** How many entries gave up sending: the status bar shows it. */
export function useUnsentCount(): number {
  return useSyncExternalStore(
    outboxStore.subscribe,
    () => unsentCount(outboxStore.current()),
    () => 0,
  );
}
