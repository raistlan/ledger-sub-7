import type { Entry, EntryType } from "~/types/api";

// An entry edit the server hasn't confirmed yet. The home screen draws it over
// the server's list, so a saved edit shows at once instead of after the round trip.

export interface PendingEdit {
  id: string;
  amount: number;
  type: EntryType;
  memo: string | null;
}

/** Reads the edit dialog's `intent=update` submission; null for anything else. */
export function parsePendingEdit(formData: FormData | undefined): PendingEdit | null {
  if (!formData || formData.get("intent") !== "update") return null;
  const id = formData.get("entryId");
  const rawAmount = formData.get("amount");
  const type = formData.get("type");
  const memo = formData.get("memo");
  if (typeof id !== "string" || typeof rawAmount !== "string") return null;
  if (type !== "expense" && type !== "credit") return null;
  const amount = parseFloat(rawAmount);
  if (isNaN(amount)) return null;
  return { id, amount, type, memo: typeof memo === "string" && memo !== "" ? memo : null };
}

/** The list with the pending edit applied; the same array when there is nothing to change. */
export function applyPendingEdit(entries: Entry[], edit: PendingEdit | null): Entry[] {
  if (!edit) return entries;
  const i = entries.findIndex((e) => e.id === edit.id);
  if (i === -1) return entries;
  const next = entries.slice();
  next[i] = { ...entries[i], amount: edit.amount, type: edit.type, memo: edit.memo };
  return next;
}
