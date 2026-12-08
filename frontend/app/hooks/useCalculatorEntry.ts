import { useState } from "react";
import { evalExpression } from "~/utils/calculator";

/** Which dialog is open on the home screen. One union, never separate booleans. */
export type DialogPhase = "none" | "negative" | "partial_cents" | "edit";

export interface PendingEntry {
  amount: number;
  type: "expense" | "credit";
  memo: string;
  date: string;
}

const OPERATORS = ["+", "-", "x", "/"];

/**
 * The home screen's calculator: keypad input, the memo step, and the dialog
 * state machine (negative result, partial cents, edit).
 *
 * onCommit receives a finished entry; the route turns it into a request. The
 * edit dialog's own state lives in useEditEntryDialog; this hook only owns
 * whether it is the open dialog (openEdit / closeEdit).
 */
export function useCalculatorEntry({
  localToday,
  isSubmitting,
  onCommit,
}: {
  localToday: string;
  isSubmitting: boolean;
  onCommit: (entry: PendingEntry) => void;
}) {
  const [display, setDisplay] = useState("");
  const [entryType, setEntryType] = useState<"expense" | "credit">("expense");
  const [showMemo, setShowMemo] = useState(false);
  const [memoText, setMemoText] = useState("");
  const [pendingExpr, setPendingExpr] = useState("");
  const [dialogPhase, setDialogPhase] = useState<DialogPhase>("none");
  const [pendingEntry, setPendingEntry] = useState<PendingEntry | null>(null);

  function commitEntry(entry: PendingEntry) {
    if (isSubmitting) return;
    onCommit(entry);
    setDisplay("");
    setMemoText("");
    setPendingExpr("");
    setShowMemo(false);
    setDialogPhase("none");
    setPendingEntry(null);
  }

  /**
   * A finished result, from = or SAVE MEMO: a negative result or one with more
   * than 2 decimals opens its dialog first; anything else is committed.
   */
  function submitResult(result: number, memo: string) {
    const snapshot: PendingEntry = { amount: result, type: entryType, memo, date: localToday };

    if (result < 0) {
      setPendingEntry(snapshot);
      setDialogPhase("negative");
      return;
    }

    const rounded = Math.round(result * 100) / 100;
    if (Math.abs(result - rounded) > 0.0001) {
      setPendingEntry(snapshot);
      setDialogPhase("partial_cents");
      return;
    }

    commitEntry({ ...snapshot, amount: rounded });
  }

  function handleKey(key: string) {
    if (showMemo) return;
    if (isSubmitting) return;

    if (key === "BS") {
      setDisplay((d) => d.slice(0, -1));
      return;
    }

    if (key === "MEMO") {
      if (!display.trim()) return;
      const result = evalExpression(display);
      if (result !== null && result > 0) {
        setPendingExpr(display);
        setShowMemo(true);
      }
      return;
    }

    if (key === "=") {
      if (!display.trim()) return;
      const result = evalExpression(display);
      if (result === null) {
        setDisplay("ERR");
        setTimeout(() => setDisplay(""), 1000);
        return;
      }

      submitResult(result, "");
      return;
    }

    // Prevent double operators
    const last = display[display.length - 1];
    if (OPERATORS.includes(key) && OPERATORS.includes(last)) {
      setDisplay((d) => d.slice(0, -1) + key);
      return;
    }
    if (OPERATORS.includes(key) && !display) return;
    setDisplay((d) => d + key);
  }

  function saveMemo() {
    const result = evalExpression(pendingExpr);
    if (result !== null && result > 0) submitResult(result, memoText);
  }

  function cancelMemo() {
    setShowMemo(false);
    setPendingExpr("");
    setMemoText("");
  }

  function cancelDialog() {
    setDialogPhase("none");
    setPendingEntry(null);
  }

  function roundDown() {
    if (!pendingEntry) return;
    commitEntry({ ...pendingEntry, amount: Math.floor(pendingEntry.amount * 100) / 100 });
  }

  function roundUp() {
    if (!pendingEntry) return;
    commitEntry({ ...pendingEntry, amount: Math.ceil(pendingEntry.amount * 100) / 100 });
  }

  function makePositive() {
    if (!pendingEntry) return;
    commitEntry({ ...pendingEntry, amount: Math.abs(pendingEntry.amount) });
  }

  function addAsCredit() {
    if (!pendingEntry) return;
    commitEntry({ ...pendingEntry, amount: Math.abs(pendingEntry.amount), type: "credit" });
  }

  return {
    display,
    entryType,
    setEntryType,
    showMemo,
    memoText,
    setMemoText,
    pendingExpr,
    dialogPhase,
    pendingEntry,
    handleKey,
    saveMemo,
    cancelMemo,
    cancelDialog,
    roundDown,
    roundUp,
    makePositive,
    addAsCredit,
    openEdit: () => setDialogPhase("edit"),
    closeEdit: () => setDialogPhase("none"),
  };
}
