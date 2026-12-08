import { applyPendingEdit, parsePendingEdit } from "./pendingEdit";
import type { Entry } from "~/types/api";

const a: Entry = { id: "a", budget_id: "b", amount: 10, type: "expense", memo: "lunch", date: "2026-12-07" };
const b: Entry = { id: "b", budget_id: "b", amount: 5, type: "credit", memo: null, date: "2026-12-08" };

function form(fields: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

const valid = { intent: "update", entryId: "a", amount: "12.5", type: "credit", memo: "dinner" };

describe("parsePendingEdit", () => {
  it("returns null with no form data", () => {
    expect(parsePendingEdit(undefined)).toBeNull();
  });

  it("parses an update submission", () => {
    expect(parsePendingEdit(form(valid))).toEqual({ id: "a", amount: 12.5, type: "credit", memo: "dinner" });
  });

  it("turns an empty memo into null", () => {
    expect(parsePendingEdit(form({ ...valid, memo: "" }))?.memo).toBeNull();
  });

  it("ignores other intents", () => {
    expect(parsePendingEdit(form({ ...valid, intent: "delete" }))).toBeNull();
  });

  it("ignores a submission with a bad amount or type", () => {
    expect(parsePendingEdit(form({ ...valid, amount: "abc" }))).toBeNull();
    expect(parsePendingEdit(form({ ...valid, type: "refund" }))).toBeNull();
  });
});

describe("applyPendingEdit", () => {
  it("returns the same array with no pending edit", () => {
    const entries = [a, b];
    expect(applyPendingEdit(entries, null)).toBe(entries);
  });

  it("replaces the edited entry's amount, type and memo in place", () => {
    const result = applyPendingEdit([a, b], { id: "a", amount: 12.5, type: "credit", memo: "dinner" });
    expect(result).toEqual([{ ...a, amount: 12.5, type: "credit", memo: "dinner" }, b]);
    expect(result[1]).toBe(b);
  });

  it("returns the same array when the entry isn't in the list", () => {
    const entries = [a, b];
    expect(applyPendingEdit(entries, { id: "zzz", amount: 1, type: "expense", memo: null })).toBe(entries);
  });
});
