// Characterization tests: they pin the calculator's behaviour as it was in
// routes/home.tsx before the logic moved into this hook.
import { act, renderHook } from "@testing-library/react";
import { useCalculatorEntry, type PendingEntry } from "./useCalculatorEntry";

const TODAY = "2030-01-02";

function setup(opts: { isSubmitting?: boolean } = {}) {
  const commits: PendingEntry[] = [];
  const hook = renderHook(
    ({ isSubmitting }) =>
      useCalculatorEntry({ localToday: TODAY, isSubmitting, onCommit: (e) => commits.push(e) }),
    { initialProps: { isSubmitting: opts.isSubmitting ?? false } },
  );
  const press = (...keys: string[]) => {
    for (const k of keys) act(() => hook.result.current.handleKey(k));
  };
  return { hook, commits, press, calc: () => hook.result.current };
}

describe("useCalculatorEntry: typing", () => {
  it("appends digits and operators", () => {
    const { press, calc } = setup();
    press("1", "2", "+", "3", ".", "5");
    expect(calc().display).toBe("12+3.5");
  });

  it("replaces an operator typed right after another", () => {
    const { press, calc } = setup();
    press("5", "+", "-");
    expect(calc().display).toBe("5-");
  });

  it("ignores an operator on an empty display", () => {
    const { press, calc } = setup();
    press("+", "x");
    expect(calc().display).toBe("");
  });

  it("BS deletes the last character", () => {
    const { press, calc } = setup();
    press("1", "2", "BS");
    expect(calc().display).toBe("1");
  });

  it("ignores every key while a submission is in flight", () => {
    const { press, calc } = setup({ isSubmitting: true });
    press("1", "=");
    expect(calc().display).toBe("");
  });
});

describe("useCalculatorEntry: =", () => {
  it("does nothing on an empty display", () => {
    const { press, commits, calc } = setup();
    press("=");
    expect(commits).toEqual([]);
    expect(calc().dialogPhase).toBe("none");
  });

  it("shows ERR for an invalid expression, then clears it", () => {
    jest.useFakeTimers();
    try {
      const { press, calc, commits } = setup();
      press("5", "/", "0", "=");
      expect(calc().display).toBe("ERR");
      act(() => jest.advanceTimersByTime(1000));
      expect(calc().display).toBe("");
      expect(commits).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("commits a valid result with the entry type and today's date, then resets", () => {
    const { press, calc, commits } = setup();
    act(() => calc().setEntryType("credit"));
    press("1", "0", "/", "4", "=");
    expect(commits).toEqual([{ amount: 2.5, type: "credit", memo: "", date: TODAY }]);
    expect(calc().display).toBe("");
    expect(calc().dialogPhase).toBe("none");
  });

  it("opens the negative dialog for a negative result", () => {
    const { press, calc, commits } = setup();
    press("5", "-", "8", "=");
    expect(calc().dialogPhase).toBe("negative");
    expect(calc().pendingEntry).toEqual({ amount: -3, type: "expense", memo: "", date: TODAY });
    expect(commits).toEqual([]);
  });

  it("negative: make positive commits the absolute amount as an expense", () => {
    const { press, calc, commits } = setup();
    press("5", "-", "8", "=");
    act(() => calc().makePositive());
    expect(commits).toEqual([{ amount: 3, type: "expense", memo: "", date: TODAY }]);
    expect(calc().dialogPhase).toBe("none");
    expect(calc().pendingEntry).toBeNull();
  });

  it("negative: add as credit commits the absolute amount as a credit", () => {
    const { press, calc, commits } = setup();
    press("5", "-", "8", "=");
    act(() => calc().addAsCredit());
    expect(commits).toEqual([{ amount: 3, type: "credit", memo: "", date: TODAY }]);
  });

  it("opens the partial-cents dialog for more than 2 decimals", () => {
    const { press, calc, commits } = setup();
    press("1", ".", "2", "3", "4", "=");
    expect(calc().dialogPhase).toBe("partial_cents");
    expect(calc().pendingEntry?.amount).toBeCloseTo(1.234);
    expect(commits).toEqual([]);
  });

  it("partial cents: round down and round up commit floor and ceil to the cent", () => {
    const down = setup();
    down.press("1", ".", "2", "3", "4", "=");
    act(() => down.calc().roundDown());
    expect(down.commits[0].amount).toBe(1.23);

    const up = setup();
    up.press("1", ".", "2", "3", "4", "=");
    act(() => up.calc().roundUp());
    expect(up.commits[0].amount).toBe(1.24);
  });

  it("cancel closes the dialog without committing", () => {
    const { press, calc, commits } = setup();
    press("5", "-", "8", "=");
    act(() => calc().cancelDialog());
    expect(calc().dialogPhase).toBe("none");
    expect(calc().pendingEntry).toBeNull();
    expect(commits).toEqual([]);
  });
});

describe("useCalculatorEntry: memo", () => {
  it("opens only for a positive result, keeping the expression", () => {
    const neg = setup();
    neg.press("5", "-", "8", "MEMO");
    expect(neg.calc().showMemo).toBe(false);

    const pos = setup();
    pos.press("5", "MEMO");
    expect(pos.calc().showMemo).toBe(true);
    expect(pos.calc().pendingExpr).toBe("5");
  });

  it("ignores keypad input while the memo is open", () => {
    const { press, calc } = setup();
    press("5", "MEMO", "6");
    expect(calc().display).toBe("5");
  });

  it("save commits the expression with the memo text, then resets", () => {
    const { press, calc, commits } = setup();
    press("1", "2", "MEMO");
    act(() => calc().setMemoText("lunch"));
    act(() => calc().saveMemo());
    expect(commits).toEqual([{ amount: 12, type: "expense", memo: "lunch", date: TODAY }]);
    expect(calc().showMemo).toBe(false);
    expect(calc().memoText).toBe("");
    expect(calc().display).toBe("");
  });

  it("save with more than 2 decimals opens the partial-cents dialog, keeping the memo", () => {
    const { press, calc, commits } = setup();
    press("1", ".", "2", "3", "4", "MEMO");
    act(() => calc().setMemoText("lunch"));
    act(() => calc().saveMemo());
    expect(commits).toEqual([]);
    expect(calc().dialogPhase).toBe("partial_cents");
    expect(calc().pendingEntry?.memo).toBe("lunch");

    act(() => calc().roundUp());
    expect(commits).toEqual([{ amount: 1.24, type: "expense", memo: "lunch", date: TODAY }]);
    expect(calc().showMemo).toBe(false);
    expect(calc().memoText).toBe("");
  });

  it("cancelling that dialog returns to the memo, unchanged", () => {
    const { press, calc, commits } = setup();
    press("1", ".", "2", "3", "4", "MEMO");
    act(() => calc().setMemoText("lunch"));
    act(() => calc().saveMemo());
    act(() => calc().cancelDialog());
    expect(calc().dialogPhase).toBe("none");
    expect(calc().showMemo).toBe(true);
    expect(calc().memoText).toBe("lunch");
    expect(commits).toEqual([]);
  });

  it("cancel closes the memo and clears it, keeping the display", () => {
    const { press, calc, commits } = setup();
    press("5", "MEMO");
    act(() => calc().setMemoText("x"));
    act(() => calc().cancelMemo());
    expect(calc().showMemo).toBe(false);
    expect(calc().memoText).toBe("");
    expect(calc().pendingExpr).toBe("");
    expect(calc().display).toBe("5");
    expect(commits).toEqual([]);
  });
});

describe("useCalculatorEntry: edit dialog phase", () => {
  it("openEdit and closeEdit drive the shared dialogPhase", () => {
    const { calc } = setup();
    act(() => calc().openEdit());
    expect(calc().dialogPhase).toBe("edit");
    act(() => calc().closeEdit());
    expect(calc().dialogPhase).toBe("none");
  });
});
