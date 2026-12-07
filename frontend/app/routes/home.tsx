import { Fragment, useEffect, useMemo, useRef, useState, Suspense } from "react";
import { useNavigation, useNavigate, useSubmit, redirect } from "react-router";
import { Await } from "react-router";
import type { Route } from "./+types/home";
import { colors, font, raisedBorder, sunkenBorder } from "~/utils/win95";
import { fmt } from "~/utils/fmt";
import { evalExpression } from "~/utils/calculator";
import {
  getWeekStart,
  getWeekEnd,
  getDaysLeft,
  formatDayLabel,
  toISODate,
} from "~/utils/weeks";
import { PipBar } from "~/components/PipBar";
import { EntryRow } from "~/components/EntryRow";
import {
  PartialCentsDialog,
  NegativeResultDialog,
} from "~/components/W95Dialog";
import { W95Btn } from "~/components/W95Btn";
import { EditEntryDialog } from "~/components/EditEntryDialog";
import { useEditEntryDialog } from "~/hooks/useEditEntryDialog";
import { buildLoginRedirect } from "~/utils/redirects";
import { ApiClient, getLocalDateFromCookie } from "~/lib/api.server";
import { useLocalToday } from "~/hooks/useLocalToday";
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
    if (isNaN(amount)) return { ok: false };
    await api.post("/entries", {
      amount,
      type: formData.get("type"),
      memo: formData.get("memo") || null,
      date: formData.get("date"),
    });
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

type DialogPhase = "none" | "negative" | "partial_cents" | "edit";

interface PendingEntry {
  amount: number;
  type: "expense" | "credit";
  memo: string;
  date: string;
}

// ── HomeEntriesSkeleton ──────────────────────────────────────────────────────

const headerStyle = {
  backgroundColor: colors.surface,
  borderBottom: `2px solid ${colors.borderDark}`,
  padding: "10px 12px 8px",
  flexShrink: 0,
} as const;

export function HomeEntriesSkeleton({
  budget,
  user,
  localToday,
}: {
  budget: Budget;
  user: User;
  localToday: string;
}) {
  const daysLeft = getDaysLeft(
    new Date(localToday + "T12:00:00"),
    user.week_start_day,
  );

  return (
    <>
      <div style={headerStyle}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
          }}
        >
          <div>
            <div style={{ color: colors.text, fontSize: 30, lineHeight: 1.1 }}>
              $---.--
              <span style={{ color: colors.textMuted, fontSize: 22 }}>
                {" "}
                / ${fmt(budget.weekly_amount)}
              </span>
            </div>
            <div style={{ color: colors.textMuted, fontSize: 17, marginTop: 2 }}>
              <span>--%</span>
              {"  •  "}
              <span>{daysLeft} DAYS LEFT</span>
            </div>
          </div>
          {/* Kebab placeholder — rendered by parent */}
        </div>
        <PipBar percentage={0} overBudget={false} />
      </div>
      <div
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <div style={{ color: colors.textDim, fontSize: 18 }}>LOADING...</div>
      </div>
    </>
  );
}

// ── HomeEntriesSection ───────────────────────────────────────────────────────

export function HomeEntriesSection({
  entries,
  budget,
  user,
  localToday,
  selectedId,
  onSelect,
  onEditOpen,
  onDelete,
}: {
  entries: Entry[];
  budget: Budget;
  user: User;
  localToday: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onEditOpen: (entry: Entry) => void;
  onDelete: (entryId: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  // Clear selectedId when revalidation removes the entry
  useEffect(() => {
    if (selectedId && !entries.find((e) => e.id === selectedId)) {
      onSelect(null);
    }
  }, [entries, selectedId, onSelect]);

  // Auto-scroll entry list to bottom
  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [entries]);

  const todayDate = new Date(localToday + "T12:00:00");
  const daysLeft = getDaysLeft(todayDate, user.week_start_day);

  const spent = entries
    .filter((e) => e.type === "expense")
    .reduce((s, e) => s + e.amount, 0);
  const credits = entries
    .filter((e) => e.type === "credit")
    .reduce((s, e) => s + e.amount, 0);
  const net = spent - credits;
  const pct =
    budget.weekly_amount > 0
      ? Math.round((net / budget.weekly_amount) * 100)
      : 0;
  const overBudget = net > budget.weekly_amount;

  const entriesWithLabels = useMemo(
    () =>
      entries.map((e) => ({
        ...e,
        dateLabel: formatDayLabel(new Date(e.date + "T12:00:00")),
      })),
    [entries],
  );

  return (
    <>
      {/* ── HEADER ── */}
      <div style={headerStyle}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
          }}
        >
          <div>
            <div style={{ color: colors.text, fontSize: 30, lineHeight: 1.1 }}>
              ${fmt(net)}
              <span style={{ color: colors.textMuted, fontSize: 22 }}>
                {" "}
                / ${fmt(budget.weekly_amount)}
              </span>
            </div>
            <div style={{ color: colors.textMuted, fontSize: 17, marginTop: 2 }}>
              <span style={{ color: overBudget ? "#cc4444" : colors.text }}>
                {`${pct}%`}
              </span>
              {"  •  "}
              <span>{daysLeft} DAYS LEFT</span>
            </div>
          </div>
          {/* Kebab button rendered by parent — slot reserved */}
        </div>
        <PipBar percentage={pct} overBudget={overBudget} />
      </div>

      {/* ── ENTRY LIST ── */}
      <div
        ref={listRef}
        style={{
          flex: 1,
          overflowY: "auto",
          overflowX: "hidden",
          minHeight: 0,
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            minHeight: "100%",
            padding: "4px 0",
          }}
        >
          <div style={{ flex: 1 }} />
          {entriesWithLabels.map((entry, idx) => {
          const prevDate = idx > 0 ? entriesWithLabels[idx - 1].date : null;
          const showSep = prevDate && prevDate !== entry.date;

          return (
            <Fragment key={entry.id}>
              {showSep && (
                <div
                  style={{
                    borderTop: `1px solid ${colors.borderDark}`,
                    margin: "2px 0",
                  }}
                />
              )}
              <EntryRow
                entry={entry}
                selected={selectedId === entry.id}
                onSelect={() =>
                  onSelect(selectedId === entry.id ? null : entry.id)
                }
                onEdit={() => onEditOpen(entry)}
                onDelete={() => onDelete(entry.id)}
                selectable
              />
            </Fragment>
          );
        })}

          {entries.length === 0 && (
            <div
              style={{
                color: colors.textDim,
                fontSize: 18,
                padding: "20px 12px",
                textAlign: "center",
              }}
            >
              NO ENTRIES THIS WEEK
            </div>
          )}
        </div>
      </div>
    </>
  );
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

  // Calculator state
  const [display, setDisplay] = useState("");
  const [entryType, setEntryType] = useState<"expense" | "credit">("expense");
  const [showMemo, setShowMemo] = useState(false);
  const [memoText, setMemoText] = useState("");
  const [pendingExpr, setPendingExpr] = useState("");

  // Dialog state machine — never two booleans
  const [dialogPhase, setDialogPhase] = useState<DialogPhase>("none");
  const [pendingEntry, setPendingEntry] = useState<PendingEntry | null>(null);

  // Selection state
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Edit entry dialog
  const editDialog = useEditEntryDialog();

  const localToday = useLocalToday(today);

  // Kebab menu
  const [showKebab, setShowKebab] = useState(false);

  const memoRef = useRef<HTMLInputElement>(null);

  // Auto-focus memo input
  useEffect(() => {
    if (showMemo && memoRef.current) {
      memoRef.current.focus();
    }
  }, [showMemo]);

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

      const snapshot: PendingEntry = {
        amount: result,
        type: entryType,
        memo: "",
        date: localToday,
      };

      if (result < 0) {
        setPendingEntry(snapshot);
        setDialogPhase("negative");
        return;
      }

      const rounded = Math.round(result * 100) / 100;
      if (Math.abs(result - rounded) > 0.0001) {
        setPendingEntry({ ...snapshot, amount: result });
        setDialogPhase("partial_cents");
        return;
      }

      commitEntry({ ...snapshot, amount: rounded });
      return;
    }

    // Prevent double operators
    const ops = ["+", "-", "x", "/"];
    const last = display[display.length - 1];
    if (ops.includes(key) && ops.includes(last)) {
      setDisplay((d) => d.slice(0, -1) + key);
      return;
    }
    if (ops.includes(key) && !display) return;
    setDisplay((d) => d + key);
  }

  function commitEntry(entry: PendingEntry) {
    if (isSubmitting) return;
    const form = new FormData();
    form.set("intent", "create");
    form.set("amount", String(Math.abs(entry.amount)));
    form.set("type", entry.type);
    form.set("memo", entry.memo);
    form.set("date", entry.date);
    submit(form, { method: "post" });
    setDisplay("");
    setMemoText("");
    setPendingExpr("");
    setShowMemo(false);
    setDialogPhase("none");
    setPendingEntry(null);
  }

  function handleDialogCancel() {
    setDialogPhase("none");
    setPendingEntry(null);
  }

  function handleRoundDown() {
    if (!pendingEntry) return;
    const val = Math.floor(pendingEntry.amount * 100) / 100;
    commitEntry({ ...pendingEntry, amount: val });
  }

  function handleRoundUp() {
    if (!pendingEntry) return;
    const val = Math.ceil(pendingEntry.amount * 100) / 100;
    commitEntry({ ...pendingEntry, amount: val });
  }

  function handleMakePositive() {
    if (!pendingEntry) return;
    commitEntry({ ...pendingEntry, amount: Math.abs(pendingEntry.amount) });
  }

  function handleAddAsCredit() {
    if (!pendingEntry) return;
    commitEntry({
      ...pendingEntry,
      amount: Math.abs(pendingEntry.amount),
      type: "credit",
    });
  }

  function handleEditCancel() {
    editDialog.cancel();
    setDialogPhase("none");
  }

  function handleEditSave(updates: {
    amount: number;
    type: "expense" | "credit";
    memo: string;
  }) {
    editDialog.save(updates);
    setDialogPhase("none");
    setSelectedId(null);
  }

  function handleLogout() {
    if (isSubmitting) return;
    submit(new FormData(), { method: "post", action: "/logout" });
  }

  const KEYS = [
    ["7", "8", "9", "/"],
    ["4", "5", "6", "x"],
    ["1", "2", "3", "-"],
    ["0", ".", "BS", "+"],
    ["MEMO", "="],
  ];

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
                setDialogPhase("edit");
              }}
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

      {/* ── KEBAB MENU BUTTON (always visible, overlaid on header) ── */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          setShowKebab((k) => !k);
        }}
        style={{
          position: "absolute",
          top: 12,
          right: 12,
          background: "none",
          border: "none",
          color: colors.textMuted,
          fontSize: 26,
          cursor: "pointer",
          padding: "2px 6px",
          fontFamily: font,
          lineHeight: 1,
          zIndex: 10,
        }}
      >
        ⋮
      </button>

      {/* ── CALCULATOR ── */}
      <div
        style={{
          backgroundColor: colors.surface,
          borderTop: `2px solid ${colors.borderDark}`,
          padding: "8px 8px 10px",
          flexShrink: 0,
        }}
      >
        {!showMemo ? (
          <>
            {/* Type Toggle */}
            <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
              <W95Btn
                active={entryType === "expense"}
                onClick={() => setEntryType("expense")}
                style={{ fontSize: 15, padding: "4px 8px", flex: 1 }}
              >
                {entryType === "expense" ? "▼ EXPENSE" : "  EXPENSE"}
              </W95Btn>
              <W95Btn
                active={entryType === "credit"}
                onClick={() => setEntryType("credit")}
                style={{
                  fontSize: 15,
                  padding: "4px 8px",
                  flex: 1,
                  color: entryType === "credit" ? colors.cyan : colors.textMuted,
                }}
              >
                {entryType === "credit" ? "▲ CREDIT" : "  CREDIT"}
              </W95Btn>
            </div>

            {/* Display */}
            <div
              style={{
                ...sunkenBorder,
                backgroundColor: "#080808",
                color: colors.text,
                fontFamily: font,
                fontSize: 28,
                padding: "8px 12px",
                marginBottom: 6,
                textAlign: "right",
                letterSpacing: "0.04em",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                minHeight: 48,
              }}
              inputMode="none"
            >
              {display || "0"}
              <span style={{ opacity: 0.5 }}>_</span>
            </div>

            {/* Keypad */}
            <div
              style={{ display: "flex", flexDirection: "column", gap: 4 }}
              inputMode="none"
            >
              {KEYS.map((row, ri) => (
                <div key={ri} style={{ display: "flex", gap: 4 }}>
                  {row.map((key) => {
                    const isDouble = key === "MEMO" || key === "=";
                    const isEq = key === "=";
                    return (
                      <button
                        key={key}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleKey(key)}
                        style={{
                          ...raisedBorder(false),
                          flex: isDouble ? 2 : 1,
                          height: 52,
                          backgroundColor: isEq ? "#000066" : colors.surface,
                          color: isEq ? "#88aaff" : colors.text,
                          fontFamily: font,
                          fontSize: 22,
                          cursor: "pointer",
                          userSelect: "none",
                          outline: "none",
                          letterSpacing: "0.05em",
                          touchAction: "none",
                        }}
                      >
                        {key === "BS" ? "DEL" : key}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </>
        ) : (
          /* Memo Mode */
          <div style={{ padding: "4px 0" }}>
            <div
              style={{
                color: colors.textMuted,
                fontSize: 16,
                letterSpacing: "0.08em",
                marginBottom: 4,
              }}
            >
              MEMO:
            </div>
            <div style={{ color: colors.text, fontSize: 24, marginBottom: 10 }}>
              {pendingExpr || "?"}{" "}
              <span style={{ color: colors.textMuted, fontSize: 18 }}>
                ({entryType.toUpperCase()})
              </span>
            </div>
            <input
              ref={memoRef}
              value={memoText}
              onChange={(e) => setMemoText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const result = evalExpression(pendingExpr);
                  if (result !== null && result > 0) {
                    commitEntry({
                      amount: result,
                      type: entryType,
                      memo: memoText,
                      date: localToday,
                    });
                  }
                }
              }}
              placeholder="enter memo..."
              style={{
                ...sunkenBorder,
                backgroundColor: "#080808",
                color: colors.text,
                fontFamily: font,
                fontSize: 24,
                padding: "8px 12px",
                width: "100%",
                outline: "none",
                boxSizing: "border-box",
                marginBottom: 8,
              }}
            />
            <div style={{ display: "flex", gap: 8 }}>
              <W95Btn
                onClick={() => {
                  setShowMemo(false);
                  setPendingExpr("");
                  setMemoText("");
                }}
                style={{ flex: 1, fontSize: 17 }}
              >
                CANCEL
              </W95Btn>
              <W95Btn
                onClick={() => {
                  const result = evalExpression(pendingExpr);
                  if (result !== null && result > 0) {
                    commitEntry({
                      amount: result,
                      type: entryType,
                      memo: memoText,
                      date: localToday,
                    });
                  }
                }}
                style={{ flex: 2, fontSize: 17 }}
              >
                SAVE MEMO
              </W95Btn>
            </div>
          </div>
        )}
      </div>

      {/* ── KEBAB MENU ── */}
      {showKebab && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "absolute",
            top: 48,
            right: 10,
            width: 170,
            backgroundColor: colors.surface,
            borderStyle: "solid",
            borderWidth: 2,
            borderTopColor: colors.borderLight,
            borderLeftColor: colors.borderLight,
            borderBottomColor: colors.borderDark,
            borderRightColor: colors.borderDark,
            zIndex: 200,
          }}
        >
          {[
            { label: "REPORTS", path: "/reports" },
            { label: "SETTINGS", path: "/settings" },
          ].map((item) => (
            <div
              key={item.label}
              onClick={() => {
                setShowKebab(false);
                navigate(item.path);
              }}
              style={{
                color: colors.text,
                fontSize: 20,
                padding: "8px 14px",
                cursor: "pointer",
                borderBottom: `1px solid ${colors.borderDark}`,
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLDivElement).style.backgroundColor =
                  "#000088";
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLDivElement).style.backgroundColor =
                  "transparent";
              }}
            >
              {item.label}
            </div>
          ))}
          <div
            style={{ borderTop: `1px solid ${colors.borderMid}`, margin: "2px 0" }}
          />
          <div
            onClick={handleLogout}
            style={{
              color: "#cc6666",
              fontSize: 20,
              padding: "8px 14px",
              cursor: "pointer",
            }}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLDivElement).style.backgroundColor =
                "#000088";
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLDivElement).style.backgroundColor =
                "transparent";
            }}
          >
            LOG OUT
          </div>
        </div>
      )}

      {/* ── DIALOGS ── */}
      {dialogPhase === "partial_cents" && pendingEntry && (
        <PartialCentsDialog
          amount={pendingEntry.amount}
          onCancel={handleDialogCancel}
          onRoundDown={handleRoundDown}
          onRoundUp={handleRoundUp}
        />
      )}
      {dialogPhase === "negative" && pendingEntry && (
        <NegativeResultDialog
          amount={pendingEntry.amount}
          onCancel={handleDialogCancel}
          onMakePositive={handleMakePositive}
          onAddAsCredit={handleAddAsCredit}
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
