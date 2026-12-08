import type { Entry } from "~/types/api";

// The queue of entries created on this device and not yet confirmed by the
// server. Pure operations on an array; the store and the sender that drive it
// live in hooks/useEntryOutbox.ts.

export type OutboxStatus = "queued" | "sending" | "failed" | "saved";

export interface OutboxItem {
  entry: Entry;
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt: number;
}

export const MAX_AUTO_ATTEMPTS = 3;
const BACKOFF_MS = [2000, 5000, 15000];

/** Wait before the next automatic attempt, after `attempts` failed ones. */
export function backoffMs(attempts: number): number {
  return BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length) - 1] ?? 0;
}

export function enqueue(q: OutboxItem[], entry: Entry): OutboxItem[] {
  return [...q, { entry, status: "queued", attempts: 0, nextAttemptAt: 0 }];
}

/** The oldest queued item that is due, or null. Failed items wait for a retry. */
export function nextDue(q: OutboxItem[], now: number): OutboxItem | null {
  return q.find((i) => i.status === "queued" && i.nextAttemptAt <= now) ?? null;
}

/** When the next queued item becomes due, or null when nothing is queued. */
export function nextWakeAt(q: OutboxItem[]): number | null {
  const times = q.filter((i) => i.status === "queued").map((i) => i.nextAttemptAt);
  return times.length ? Math.min(...times) : null;
}

function update(q: OutboxItem[], id: string, f: (i: OutboxItem) => OutboxItem): OutboxItem[] {
  return q.map((i) => (i.entry.id === id ? f(i) : i));
}

export const markSending = (q: OutboxItem[], id: string) =>
  update(q, id, (i) => ({ ...i, status: "sending" }));

export const markSaved = (q: OutboxItem[], id: string) =>
  update(q, id, (i) => ({ ...i, status: "saved" }));

/** A failed attempt: back off and try again, or stop at failed after MAX_AUTO_ATTEMPTS. */
export function markAttemptFailed(q: OutboxItem[], id: string, now: number): OutboxItem[] {
  return update(q, id, (i) => {
    const attempts = i.attempts + 1;
    return attempts >= MAX_AUTO_ATTEMPTS
      ? { ...i, attempts, status: "failed" }
      : { ...i, attempts, status: "queued", nextAttemptAt: now + backoffMs(attempts) };
  });
}

/** Back in line, due now (a send interrupted by a lost session). */
export const requeue = (q: OutboxItem[], id: string) =>
  update(q, id, (i) => ({ ...i, status: "queued", nextAttemptAt: 0 }));

/** A manual retry: a fresh set of automatic attempts. */
export const retry = (q: OutboxItem[], id: string) =>
  update(q, id, (i) => ({ ...i, status: "queued", attempts: 0, nextAttemptAt: 0 }));

/** Every failed item gets a fresh set of attempts (the connection came back). */
export const retryFailed = (q: OutboxItem[]) =>
  q.map((i) => (i.status === "failed" ? { ...i, status: "queued" as const, attempts: 0, nextAttemptAt: 0 } : i));

export const remove = (q: OutboxItem[], id: string) => q.filter((i) => i.entry.id !== id);

/** Drop saved items once the server list has them. */
export function pruneSaved(q: OutboxItem[], serverIds: Set<string>): OutboxItem[] {
  const next = q.filter((i) => !(i.status === "saved" && serverIds.has(i.entry.id)));
  return next.length === q.length ? q : next;
}

export function unsentCount(q: OutboxItem[]): number {
  return q.filter((i) => i.status === "failed").length;
}

/**
 * A queue read back from storage. A send that was in flight when the page died
 * is queued again: the entry's id makes the resend safe. Anything unreadable is
 * an empty queue.
 */
export function parseStored(raw: string | null): OutboxItem[] {
  if (!raw) return [];
  try {
    const items = JSON.parse(raw) as OutboxItem[];
    if (!Array.isArray(items)) return [];
    return items.map((i) => (i.status === "sending" ? { ...i, status: "queued" } : i));
  } catch {
    return [];
  }
}
