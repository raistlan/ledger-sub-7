import { act, renderHook } from "@testing-library/react";
import { createForm, useParallelCreates } from "./useParallelCreates";
import type { Entry } from "~/types/api";

const mockSubmit = jest.fn();
jest.mock("react-router", () => ({ useSubmit: () => mockSubmit }));

const pending = (amount: number) => ({ amount, type: "expense" as const, memo: "coffee", date: "2030-01-02" });

const entry = (id: string): Entry => ({
  id,
  budget_id: "b1",
  amount: 4.5,
  type: "expense",
  memo: "coffee",
  date: "2030-01-02",
});

beforeEach(() => mockSubmit.mockReset());

describe("createForm", () => {
  it("carries the client id and the entry's fields", () => {
    const form = createForm(entry("a"));
    expect(Object.fromEntries(form)).toEqual({
      intent: "create",
      id: "a",
      amount: "4.5",
      type: "expense",
      memo: "coffee",
      date: "2030-01-02",
    });
  });
});

describe("useParallelCreates", () => {
  it("submits each entry at once on its own fetcher, without navigating", () => {
    const { result } = renderHook(() => useParallelCreates("b1"));
    act(() => result.current.add(pending(1)));
    act(() => result.current.add(pending(-2)));
    expect(mockSubmit).toHaveBeenCalledTimes(2);
    const [first, second] = result.current.outgoing.map((x) => x.entry);
    expect(first.id).not.toBe(second.id);
    expect(second).toMatchObject({ budget_id: "b1", amount: 2, memo: "coffee" });
    expect(mockSubmit.mock.calls[1][1]).toMatchObject({ navigate: false, fetcherKey: `create:${second.id}` });
    expect(result.current.unsaved.map((u) => u.status)).toEqual(["pending", "pending"]);
  });

  it("marks a failed entry, and resubmits it with the same id on retry", () => {
    const { result } = renderHook(() => useParallelCreates("b1"));
    act(() => result.current.add(pending(1)));
    const id = result.current.outgoing[0].entry.id;
    act(() => result.current.setOutcome(id, "failed"));
    expect(result.current.unsaved[0].status).toBe("failed");
    act(() => result.current.retry(id));
    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(mockSubmit.mock.calls[1][1]).toMatchObject({ fetcherKey: `create:${id}` });
    expect(result.current.unsaved[0].status).toBe("pending");
  });

  it("drops saved, ejected and discarded entries", () => {
    const { result } = renderHook(() => useParallelCreates("b1"));
    act(() => [1, 2, 3].forEach((n) => result.current.add(pending(n))));
    const [a, b, c] = result.current.outgoing.map((x) => x.entry.id);
    act(() => result.current.setOutcome(a, "saved"));
    act(() => result.current.setOutcome(b, "ejected"));
    act(() => result.current.discard(c));
    expect(result.current.outgoing).toEqual([]);
  });
});
