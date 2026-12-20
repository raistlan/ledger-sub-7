import { act, renderHook, waitFor } from "@testing-library/react";
import { createOutboxStore, createSender, useEntryOutbox, type SendResult } from "./useEntryOutbox";
import { MAX_AUTO_ATTEMPTS, enqueue, markSending } from "~/utils/outbox";
import type { Entry } from "~/types/api";

const mockRevalidate = jest.fn();
jest.mock("react-router", () => ({
  useRevalidator: () => ({ revalidate: mockRevalidate }),
}));

const entry = (id: string): Entry => ({
  id,
  budget_id: "b1",
  amount: 1,
  type: "expense",
  memo: null,
  date: "2030-01-02",
});

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe("createOutboxStore", () => {
  it("persists each user's queue under its own key", () => {
    const storage = memoryStorage();
    const store = createOutboxStore(storage);
    store.get("u1");
    store.change((q) => enqueue(q, entry("a")));
    expect(store.get("u2")).toEqual([]);
    expect(JSON.parse(storage.data.get("l7.outbox.u1")!)[0].entry.id).toBe("a");
  });

  it("reads a saved queue back, requeueing an interrupted send", () => {
    const storage = memoryStorage();
    storage.setItem("l7.outbox.u1", JSON.stringify(markSending(enqueue([], entry("a")), "a")));
    expect(createOutboxStore(storage).get("u1")[0].status).toBe("queued");
  });

  it("tells subscribers about changes, and ignores changes before any user", () => {
    const store = createOutboxStore(memoryStorage());
    const listener = jest.fn();
    store.subscribe(listener);
    store.change((q) => enqueue(q, entry("a")));
    expect(listener).not.toHaveBeenCalled();
    store.get("u1");
    store.change((q) => enqueue(q, entry("a")));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("reloads when another tab writes this user's key", () => {
    const storage = memoryStorage();
    const store = createOutboxStore(storage);
    store.get("u1");
    storage.setItem("l7.outbox.u1", JSON.stringify(enqueue([], entry("x"))));
    store.reloadIfMine("l7.outbox.u2");
    expect(store.current()).toEqual([]);
    store.reloadIfMine("l7.outbox.u1");
    expect(store.current()[0].entry.id).toBe("x");
  });
});

describe("createSender", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function setup(results: Record<string, SendResult[]>) {
    const store = createOutboxStore(memoryStorage());
    store.get("u1");
    const sent: string[] = [];
    const callbacks = { onSettled: jest.fn(), onAuthLost: jest.fn() };
    const sender = createSender({
      store,
      send: async (e) => {
        sent.push(e.id);
        return results[e.id]?.shift() ?? { ok: true };
      },
      now: () => Date.now(),
      lock: (f) => f(),
      ...callbacks,
    });
    const add = (...ids: string[]) => ids.forEach((id) => store.change((q) => enqueue(q, entry(id))));
    return { store, sender, sent, add, ...callbacks };
  }

  it("sends in order, one at a time, and settles once", async () => {
    const { sender, sent, add, store, onSettled } = setup({});
    add("a", "b", "c");
    await sender.drain();
    expect(sent).toEqual(["a", "b", "c"]);
    expect(store.current().map((i) => i.status)).toEqual(["saved", "saved", "saved"]);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("retries after a backoff and gives up at failed", async () => {
    const fail: SendResult = { ok: false, retry: true };
    const { sender, sent, add, store, onSettled } = setup({ a: [fail, fail, fail] });
    add("a");
    await sender.drain();
    expect(store.current()[0].status).toBe("queued");
    await jest.advanceTimersByTimeAsync(2000);
    await jest.advanceTimersByTimeAsync(5000);
    expect(sent).toEqual(Array(MAX_AUTO_ATTEMPTS).fill("a"));
    expect(store.current()[0].status).toBe("failed");
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("keeps sending later entries while an earlier one backs off", async () => {
    const { sender, sent, add } = setup({ a: [{ ok: false, retry: true }] });
    add("a", "b");
    await sender.drain();
    expect(sent).toEqual(["a", "b"]);
  });

  it("ejects an entry the server rejects", async () => {
    const { sender, add, store } = setup({ a: [{ ok: false, retry: false }] });
    add("a", "b");
    await sender.drain();
    expect(store.current().map((i) => i.entry.id)).toEqual(["b"]);
  });

  it("stops on a lost session and keeps the entry queued", async () => {
    const { sender, sent, add, store, onAuthLost } = setup({ a: [{ ok: false, auth: true }] });
    add("a", "b");
    await sender.drain();
    expect(sent).toEqual(["a"]);
    expect(store.current().map((i) => i.status)).toEqual(["queued", "queued"]);
    expect(onAuthLost).toHaveBeenCalled();
  });

  it("online() gives failed entries a fresh set of attempts", async () => {
    const fail: SendResult = { ok: false, retry: true };
    const { sender, add, store } = setup({ a: [fail, fail, fail] });
    add("a");
    await sender.drain();
    await jest.advanceTimersByTimeAsync(7000);
    expect(store.current()[0].status).toBe("failed");
    await sender.online();
    expect(store.current()[0].status).toBe("saved");
  });

  it("stop() ends the retries; start() picks them up again", async () => {
    const { sender, sent, add } = setup({ a: [{ ok: false, retry: true }] });
    add("a");
    await sender.start();
    sender.stop();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(sent).toEqual(["a"]);
    await sender.start();
    expect(sent).toEqual(["a", "a"]);
  });

  it("a restart during a send neither repeats it nor loses the rest", async () => {
    const { sender, sent, add, onSettled } = setup({});
    add("a", "b");
    const draining = sender.start();
    sender.stop();
    void sender.start();
    await draining;
    expect(sent).toEqual(["a", "b"]);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });
});

describe("useEntryOutbox", () => {
  beforeEach(() => mockRevalidate.mockReset());
  afterEach(() => {
    localStorage.clear();
    delete (global as { fetch?: unknown }).fetch;
  });

  it("shows an added entry at once, saves it, and revalidates", async () => {
    const posted: unknown[] = [];
    (global as { fetch?: unknown }).fetch = jest.fn(async (_url: string, init: RequestInit) => {
      posted.push(JSON.parse(init.body as string));
      return { ok: true, json: async () => ({ ok: true }) };
    });
    const { result } = renderHook(() => useEntryOutbox("u-hook", new Promise<never>(() => {})));

    act(() => result.current.add(entry("a")));

    expect(result.current.queue[0].entry.id).toBe("a");
    await waitFor(() => expect(mockRevalidate).toHaveBeenCalled());
    expect(posted).toEqual([entry("a")]);
    expect(result.current.queue[0].status).toBe("saved");
  });

  /** fetch that saves everything, holding each answer until release(). */
  function holdFetch() {
    const posted: string[] = [];
    const held: Array<() => void> = [];
    (global as { fetch?: unknown }).fetch = jest.fn((_url: string, init: RequestInit) => {
      posted.push(JSON.parse(init.body as string).id);
      return new Promise((resolve) => held.push(() => resolve({ ok: true, json: async () => ({ ok: true }) })));
    });
    return { posted, release: () => act(async () => held.shift()?.()) };
  }

  const renderOutbox = (userId: string, list: Promise<Entry[]>) =>
    renderHook(({ list }) => useEntryOutbox(userId, list), { initialProps: { list } });

  it("sends a queue left from an earlier visit", async () => {
    localStorage.setItem("l7.outbox.u-left", JSON.stringify(enqueue([], entry("old"))));
    const { posted, release } = holdFetch();
    renderOutbox("u-left", Promise.resolve([]));
    await waitFor(() => expect(posted).toEqual(["old"]));
    await release();
    expect(mockRevalidate).toHaveBeenCalledTimes(1);
  });

  it("drops a saved row once the server list has it", async () => {
    const { posted, release } = holdFetch();
    const { result, rerender } = renderOutbox("u-prune", Promise.resolve([]));
    act(() => result.current.add(entry("a")));
    await waitFor(() => expect(posted).toEqual(["a"]));
    await release();
    expect(result.current.queue[0].status).toBe("saved");
    await act(async () => rerender({ list: Promise.resolve([entry("a")]) }));
    expect(result.current.queue).toEqual([]);
  });

  it("a new server list during a send neither repeats the send nor skips the refresh", async () => {
    const { posted, release } = holdFetch();
    const { result, rerender } = renderOutbox("u-mid", Promise.resolve([]));
    act(() => result.current.add(entry("a")));
    await waitFor(() => expect(posted).toEqual(["a"]));
    await act(async () => rerender({ list: Promise.resolve([]) }));
    await release();
    expect(posted).toEqual(["a"]);
    expect(mockRevalidate).toHaveBeenCalledTimes(1);
  });

  it("stops sending after unmount", async () => {
    const { posted, release } = holdFetch();
    const { result, unmount } = renderOutbox("u-gone", Promise.resolve([]));
    act(() => result.current.add(entry("a")));
    act(() => result.current.add(entry("b")));
    await waitFor(() => expect(posted).toEqual(["a"]));
    unmount();
    await release();
    expect(posted).toEqual(["a"]);
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it("retries failed entries when the connection returns", async () => {
    const failed = [{ entry: entry("f"), status: "failed", attempts: 3, nextAttemptAt: 0 }];
    localStorage.setItem("l7.outbox.u-online", JSON.stringify(failed));
    const { posted } = holdFetch();
    renderOutbox("u-online", Promise.resolve([]));
    expect(posted).toEqual([]);
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(posted).toEqual(["f"]));
  });
});
