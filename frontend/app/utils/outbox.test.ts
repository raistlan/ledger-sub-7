import {
  MAX_AUTO_ATTEMPTS,
  backoffMs,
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
} from "./outbox";
import type { Entry } from "~/types/api";

const entry = (id: string, amount = 1): Entry => ({
  id,
  budget_id: "b1",
  amount,
  type: "expense",
  memo: null,
  date: "2030-01-02",
});

const queueOf = (...ids: string[]) => ids.reduce<OutboxItem[]>((q, id) => enqueue(q, entry(id)), []);

describe("outbox: order", () => {
  it("sends the oldest due item first", () => {
    expect(nextDue(queueOf("a", "b", "c"), 0)?.entry.id).toBe("a");
  });

  it("skips items that are sending, saved or failed", () => {
    let q = queueOf("a", "b", "c", "d");
    q = markSending(q, "a");
    q = markSaved(q, "b");
    for (let i = 0; i < MAX_AUTO_ATTEMPTS; i++) q = markAttemptFailed(q, "c", 0);
    expect(nextDue(q, 0)?.entry.id).toBe("d");
  });

  it("returns null when nothing is due yet", () => {
    const q = markAttemptFailed(queueOf("a"), "a", 1000);
    expect(nextDue(q, 1000)).toBeNull();
    expect(nextDue(q, 1000 + backoffMs(1))?.entry.id).toBe("a");
  });
});

describe("outbox: failed attempts", () => {
  it("backs off 2 s, then 5 s", () => {
    let q = markAttemptFailed(queueOf("a"), "a", 0);
    expect(q[0]).toMatchObject({ status: "queued", attempts: 1, nextAttemptAt: 2000 });
    q = markAttemptFailed(q, "a", 2000);
    expect(q[0]).toMatchObject({ status: "queued", attempts: 2, nextAttemptAt: 7000 });
  });

  it("stops at failed after the last automatic attempt", () => {
    let q = queueOf("a");
    for (let i = 0; i < MAX_AUTO_ATTEMPTS; i++) q = markAttemptFailed(q, "a", 0);
    expect(q[0].status).toBe("failed");
    expect(unsentCount(q)).toBe(1);
    expect(nextWakeAt(q)).toBeNull();
  });

  it("a manual retry starts a fresh set of attempts, due now", () => {
    let q = queueOf("a");
    for (let i = 0; i < MAX_AUTO_ATTEMPTS; i++) q = markAttemptFailed(q, "a", 0);
    q = retry(q, "a");
    expect(q[0]).toMatchObject({ status: "queued", attempts: 0, nextAttemptAt: 0 });
  });

  it("retryFailed requeues every failed item and leaves the rest", () => {
    let q = queueOf("a", "b");
    for (let i = 0; i < MAX_AUTO_ATTEMPTS; i++) q = markAttemptFailed(q, "a", 0);
    q = markSending(q, "b");
    q = retryFailed(q);
    expect(q.map((i) => i.status)).toEqual(["queued", "sending"]);
  });

  it("requeue makes an item due now without resetting its attempts", () => {
    let q = markAttemptFailed(queueOf("a"), "a", 0);
    q = requeue(markSending(q, "a"), "a");
    expect(q[0]).toMatchObject({ status: "queued", attempts: 1, nextAttemptAt: 0 });
  });
});

describe("outbox: wake time", () => {
  it("is the earliest due time among queued items", () => {
    let q = queueOf("a", "b");
    q = markAttemptFailed(q, "a", 100);
    q = markAttemptFailed(q, "b", 0);
    expect(nextWakeAt(q)).toBe(2000);
  });
});

describe("outbox: leaving the queue", () => {
  it("remove drops an item", () => {
    expect(remove(queueOf("a", "b"), "a").map((i) => i.entry.id)).toEqual(["b"]);
  });

  it("pruneSaved drops saved items the server has, and nothing else", () => {
    let q = queueOf("a", "b", "c");
    q = markSaved(q, "a");
    q = markSaved(q, "b");
    expect(pruneSaved(q, new Set(["a", "c"])).map((i) => i.entry.id)).toEqual(["b", "c"]);
  });

  it("pruneSaved returns the same array when nothing changes", () => {
    const q = queueOf("a");
    expect(pruneSaved(q, new Set(["x"]))).toBe(q);
  });
});

describe("outbox: parseStored", () => {
  it("requeues a send that was in flight", () => {
    const q = markSending(queueOf("a"), "a");
    expect(parseStored(JSON.stringify(q))[0].status).toBe("queued");
  });

  it("treats missing or unreadable storage as an empty queue", () => {
    expect(parseStored(null)).toEqual([]);
    expect(parseStored("not json")).toEqual([]);
    expect(parseStored('{"a":1}')).toEqual([]);
  });
});
