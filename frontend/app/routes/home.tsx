import { useState, Suspense } from "react";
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
import { CreateTracker } from "~/components/CreateTracker";
import { useParallelCreates } from "~/hooks/useParallelCreates";
import { Calculator } from "~/components/Calculator";
import { KebabMenu } from "~/components/KebabMenu";
import { useEditEntryDialog } from "~/hooks/useEditEntryDialog";
import { buildLoginRedirect } from "~/utils/redirects";
import { ApiClient, getLocalDateFromCookie } from "~/lib/api.server";
import { useLocalToday } from "~/hooks/useLocalToday";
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

  if (intent === "create") {
    const rawAmount = formData.get("amount");
    if (typeof rawAmount !== "string") return { ok: false };
    const amount = parseFloat(rawAmount);
    if (isNaN(amount)) return { ok: false, eject: true };
    try {
      await api.post("/entries", {
        id: formData.get("id") || undefined,
        amount,
        type: formData.get("type"),
        memo: formData.get("memo") || null,
        date: formData.get("date"),
      });
    } catch (e) {
      if (e instanceof Response && e.status === 401) throw e;
      // 4xx: the server rejected this entry, retrying won't help: eject it.
      const eject = e instanceof Response && e.status >= 400 && e.status < 500;
      return { ok: false, eject };
    }
    return { ok: true };
  }

  if (intent === "delete") {
    const entryId = formData.get("entryId");
    if (typeof entryId !== "string") return { ok: false };
    await api.delete(`/entries/${entryId}`);
    return { ok: true };
  }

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

  const localToday = useLocalToday(today);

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
    onCommit: (entry) => creates.add(entry),
  });

  // New entries go out in parallel, one fetcher each (hooks/useParallelCreates.ts).
  const creates = useParallelCreates(budget.id);

  // Selection state
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Edit entry dialog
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
    submit(new FormData(), { method: "post", action: "/logout" });
  }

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
      <Suspense
        fallback={
          <HomeEntriesSkeleton
            budget={budget}
            user={user}
            localToday={localToday}
          />
        }
      >
        <Await resolve={entriesDeferred}>
          {(entries: Entry[]) => (
            <HomeEntriesSection
              entries={entries}
              budget={budget}
              user={user}
              localToday={localToday}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onEditOpen={(entry) => {
                editDialog.open(entry);
                openEdit();
              }}
              unsaved={creates.unsaved}
              onRetry={creates.retry}
              onDiscard={creates.discard}
              onDelete={(entryId) => {
                const form = new FormData();
                form.set("intent", "delete");
                form.set("entryId", entryId);
                submit(form, { method: "post" });
              }}
            />
          )}
        </Await>
      </Suspense>

      {creates.outgoing.map((x) => (
        <CreateTracker key={x.entry.id} id={x.entry.id} onOutcome={creates.setOutcome} />
      ))}

      {/* ── KEBAB MENU (always visible, overlaid on header) ── */}
      <KebabMenu
        open={showKebab}
        onToggle={() => setShowKebab((k) => !k)}
        onNavigate={(path) => {
          setShowKebab(false);
          navigate(path);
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
