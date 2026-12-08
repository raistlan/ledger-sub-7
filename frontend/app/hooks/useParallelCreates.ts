import { useCallback, useMemo, useState } from "react";
import { useSubmit } from "react-router";
import type { Entry } from "~/types/api";
import type { UnsavedEntry } from "~/components/HomeEntries";
import type { CreateOutcome } from "~/components/CreateTracker";
import type { PendingEntry } from "~/hooks/useCalculatorEntry";

// Option 1: every new entry is submitted at once through its own fetcher
// (key "create:<id>"), in parallel with any others still in flight. Each entry
// stays listed here until its fetcher reports it saved or rejected.

export interface Outgoing {
  entry: Entry;
  outcome: CreateOutcome;
}

export function createForm(entry: Entry): FormData {
  const form = new FormData();
  form.set("intent", "create");
  form.set("id", entry.id);
  form.set("amount", String(entry.amount));
  form.set("type", entry.type);
  form.set("memo", entry.memo ?? "");
  form.set("date", entry.date);
  return form;
}

export function useParallelCreates(budgetId: string) {
  const submit = useSubmit();
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);

  function send(entry: Entry) {
    submit(createForm(entry), {
      method: "post",
      action: "/?index",
      navigate: false,
      fetcherKey: `create:${entry.id}`,
    });
  }

  /** A committed calculator entry: it gets its id here, and goes out at once. */
  function add(pending: PendingEntry) {
    const entry: Entry = {
      id: crypto.randomUUID(),
      budget_id: budgetId,
      amount: Math.abs(pending.amount),
      type: pending.type,
      memo: pending.memo || null,
      date: pending.date,
    };
    setOutgoing((o) => [...o, { entry, outcome: "pending" }]);
    send(entry);
  }

  function retry(id: string) {
    const item = outgoing.find((x) => x.entry.id === id);
    if (!item) return;
    setOutgoing((o) => o.map((x) => (x.entry.id === id ? { ...x, outcome: "pending" } : x)));
    send(item.entry);
  }

  function discard(id: string) {
    setOutgoing((o) => o.filter((x) => x.entry.id !== id));
  }

  /** From CreateTracker. Saved and ejected entries leave the list. */
  const setOutcome = useCallback((id: string, outcome: CreateOutcome) => {
    setOutgoing((o) =>
      outcome === "saved" || outcome === "ejected"
        ? o.filter((x) => x.entry.id !== id)
        : o.map((x) => (x.entry.id === id && x.outcome !== outcome ? { ...x, outcome } : x)),
    );
  }, []);

  const unsaved = useMemo<UnsavedEntry[]>(
    () =>
      outgoing.map((x) => ({ entry: x.entry, status: x.outcome === "failed" ? "failed" : "pending" })),
    [outgoing],
  );

  return { outgoing, unsaved, add, retry, discard, setOutcome };
}
