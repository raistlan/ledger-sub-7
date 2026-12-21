import { useState } from "react";
import { useFetcher } from "react-router";
import type { Entry } from "~/types/api";
import { parsePendingEdit } from "~/utils/pendingEdit";

export function useEditEntryDialog() {
  const fetcher = useFetcher();
  const [editingEntry, setEditingEntry] = useState<Entry | null>(null);

  const isOpen = editingEntry !== null;

  // The fetcher keeps the submitted form until the action and the revalidation
  // after it finish, so this covers the whole gap before the fresh list arrives.
  const pendingEdit = parsePendingEdit(fetcher.formData);

  function open(entry: Entry) {
    setEditingEntry(entry);
  }

  function cancel() {
    setEditingEntry(null);
    fetcher.reset();
  }

  function save(updates: { amount: number; type: "expense" | "credit"; memo: string }) {
    if (!editingEntry) return;
    const form = new FormData();
    form.set("intent", "update");
    form.set("entryId", editingEntry.id);
    form.set("amount", String(updates.amount));
    form.set("type", updates.type);
    form.set("memo", updates.memo);
    form.set("date", editingEntry.date);
    void fetcher.submit(form, { method: "post" });
    setEditingEntry(null);
  }

  return { editingEntry, isOpen, open, cancel, save, pendingEdit, fetcher };
}
