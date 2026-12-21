import { useState, useMemo, Suspense } from "react";
import { useNavigation, useNavigate, useSubmit, redirect } from "react-router";
import { Await } from "react-router";
import type { Route } from "./+types/home";
import { colors, font } from "~/utils/win95";
import { getWeekStart, getWeekEnd, toISODate } from "~/utils/weeks";
import {
  PartialCentsDialog,
  NegativeResultDialog,
} from "~/components/W95Dialog";
import { EditEntryDialog } from "~/components/EditEntryDialog";
import { HomeEntriesSection, HomeEntriesSkeleton } from "~/components/HomeEntries";
import { useEntryOutbox, toUnsaved } from "~/hooks/useEntryOutbox";
import { useDeleteEntry } from "~/hooks/useDeleteEntry";
import { Calculator } from "~/components/Calculator";
import { KebabMenu } from "~/components/KebabMenu";
import { useEditEntryDialog } from "~/hooks/useEditEntryDialog";
import { applyPendingEdit } from "~/utils/pendingEdit";
import { buildLoginRedirect } from "~/utils/redirects";
import { ApiClient, getLocalDateFromCookie } from "~/lib/api.server";
import { useWeekRefresh } from "~/hooks/useWeekRefresh";
import { useCalculatorEntry } from "~/hooks/useCalculatorEntry";
import type { Entry, Budget, User } from "~/types/api";
export { SessionExpiredBoundary as ErrorBoundary } from "~/components/SessionExpiredBoundary";

export function meta() {
  return [{ title: "Ledger Sub 7" }];
}

export async function loader({ request, url }: Route.LoaderArgs) {
  const cookie = request.headers.get("Cookie") ?? "";
  const api = new ApiClient(cookie);
  const today = getLocalDateFromCookie(cookie);

  // Parallel: user and budget don't depend on each other
  let user: User;
  let budget: Budget;
  try {
    [user, budget] = await Promise.all([
      api.get<User>("/auth/me"),
      api.get<Budget>("/budget"),
    ]);
  } catch (e) {
    if (e instanceof Response && e.status === 401) {
      throw redirect(buildLoginRedirect(url.pathname));
    }
    throw e;
  }

  const weekStart = getWeekStart(today, user.week_start_day);
  const weekEnd = getWeekEnd(today, user.week_start_day);

  // Return entries as an unresolved Promise — RR v7 streams it via <Await>
  return {
    user,
    budget,
    today: toISODate(today),
    entries: api.get<Entry[]>(
      `/entries?start=${toISODate(weekStart)}&end=${toISODate(weekEnd)}&limit=200`,
    ),
  };
}

export async function action({ request }: Route.ActionArgs) {
  const api = new ApiClient(request.headers.get("Cookie") ?? "");
  const formData = await request.formData();
  const intent = formData.get("intent");
  if (typeof intent !== "string") return { ok: false };

  if (intent === "update") {
    const entryId = formData.get("entryId");
    if (typeof entryId !== "string") return { ok: false };
    const rawAmount = formData.get("amount");
    if (typeof rawAmount !== "string") return { ok: false };
    const amount = parseFloat(rawAmount);
    if (isNaN(amount)) return { ok: false };
    await api.put(`/entries/${entryId}`, {
      amount,
      type: formData.get("type"),
      memo: formData.get("memo"),
      date: formData.get("date"),
    });
    return { ok: true };
  }

  return { ok: false };
}

// ── HomePage ─────────────────────────────────────────────────────────────────

export default function HomePage({ loaderData }: Route.ComponentProps) {
  const { budget, user, today } = loaderData;
  // RR v7 defer types may not reflect Promise<> — cast to be safe
  const entriesDeferred = loaderData.entries as unknown as Promise<Entry[]>;

  const navigation = useNavigation();
  const navigate = useNavigate();
  const submit = useSubmit();

  const isSubmitting = navigation.state !== "idle";

  const { localToday, stale } = useWeekRefresh(today, user.week_start_day);

  // Calculator, memo and the dialog state machine (hooks/useCalculatorEntry.ts)
  const {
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
    openEdit,
    closeEdit,
  } = useCalculatorEntry({
    localToday,
    isSubmitting,
    onCommit: (entry) =>
      entryOutbox.add({
        id: crypto.randomUUID(),
        budget_id: budget.id,
        amount: Math.abs(entry.amount),
        type: entry.type,
        memo: entry.memo || null,
        date: entry.date,
      }),
  });

  // New entries wait in a persisted queue until saved (hooks/useEntryOutbox.ts).
  const entryOutbox = useEntryOutbox(user.id, entriesDeferred);
  const unsaved = useMemo(() => toUnsaved(entryOutbox.queue), [entryOutbox.queue]);

  // DEL hides the row at once; it comes back if the delete fails (hooks/useDeleteEntry.ts).
  const deletes = useDeleteEntry();

  // Selection state
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Edit entry dialog. A saved edit is drawn over the list until the server's
  // list replaces it (utils/pendingEdit.ts).
  const editDialog = useEditEntryDialog();

  // Kebab menu
  const [showKebab, setShowKebab] = useState(false);

  function handleEditCancel() {
    editDialog.cancel();
    closeEdit();
  }

  function handleEditSave(updates: {
    amount: number;
    type: "expense" | "credit";
    memo: string;
  }) {
    editDialog.save(updates);
    closeEdit();
    setSelectedId(null);
  }

  function handleLogout() {
    if (isSubmitting) return;
    void submit(new FormData(), { method: "post", action: "/logout" });
  }

  const entriesSkeleton = (
    <HomeEntriesSkeleton budget={budget} user={user} localToday={localToday} />
  );

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        backgroundColor: colors.bg,
        display: "flex",
        flexDirection: "column",
        fontFamily: font,
        position: "relative",
        overflow: "hidden",
      }}
      onClick={() => showKebab && setShowKebab(false)}
    >
      {/* ── HEADER + ENTRY LIST (deferred) ── */}
      {stale ? (
        entriesSkeleton
      ) : (
        <Suspense fallback={entriesSkeleton}>
          <Await resolve={entriesDeferred}>
            {(entries: Entry[]) => (
              <HomeEntriesSection
                entries={applyPendingEdit(entries, editDialog.pendingEdit)}
                budget={budget}
                user={user}
                localToday={localToday}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onEditOpen={(entry) => {
                  editDialog.open(entry);
                  openEdit();
                }}
                unsaved={unsaved}
                onRetry={entryOutbox.retry}
                onDiscard={entryOutbox.discard}
                hiddenIds={deletes.hiddenIds}
                onDelete={deletes.remove}
              />
            )}
          </Await>
        </Suspense>
      )}

      {/* ── KEBAB MENU (always visible, overlaid on header) ── */}
      <KebabMenu
        open={showKebab}
        onToggle={() => setShowKebab((k) => !k)}
        onNavigate={(path) => {
          setShowKebab(false);
          void navigate(path);
        }}
        onLogout={handleLogout}
      />

      {/* ── CALCULATOR ── */}
      <Calculator
        display={display}
        entryType={entryType}
        onTypeChange={setEntryType}
        onKey={handleKey}
        showMemo={showMemo}
        pendingExpr={pendingExpr}
        memoText={memoText}
        onMemoChange={setMemoText}
        onSaveMemo={saveMemo}
        onCancelMemo={cancelMemo}
      />

      {/* ── DIALOGS ── */}
      {dialogPhase === "partial_cents" && pendingEntry && (
        <PartialCentsDialog
          amount={pendingEntry.amount}
          onCancel={cancelDialog}
          onRoundDown={roundDown}
          onRoundUp={roundUp}
        />
      )}
      {dialogPhase === "negative" && pendingEntry && (
        <NegativeResultDialog
          amount={pendingEntry.amount}
          onCancel={cancelDialog}
          onMakePositive={makePositive}
          onAddAsCredit={addAsCredit}
        />
      )}
      {dialogPhase === "edit" && editDialog.editingEntry && (
        <EditEntryDialog
          entry={editDialog.editingEntry}
          onCancel={handleEditCancel}
          onSave={handleEditSave}
        />
      )}
    </div>
  );
}
