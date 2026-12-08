import { Fragment, useEffect, useMemo, useRef } from "react";
import { colors } from "~/utils/win95";
import { fmt } from "~/utils/fmt";
import { getDaysLeft, formatDayLabel } from "~/utils/weeks";
import { PipBar } from "~/components/PipBar";
import { EntryRow } from "~/components/EntryRow";
import type { Entry, Budget, User } from "~/types/api";

/** An entry created on this device that the server hasn't confirmed yet. */
export interface UnsavedEntry {
  entry: Entry;
  status: "pending" | "failed";
}

const NO_UNSAVED: UnsavedEntry[] = [];
const NONE_HIDDEN: ReadonlySet<string> = new Set();

/**
 * Server rows, minus those being deleted, then this device's unsaved rows the
 * server doesn't have yet.
 */
function mergeUnsaved(serverEntries: Entry[], unsaved: UnsavedEntry[], hiddenIds: ReadonlySet<string>) {
  const serverIds = new Set(serverEntries.map((e) => e.id));
  const extra = unsaved.filter((u) => !serverIds.has(u.entry.id));
  const shown = hiddenIds.size ? serverEntries.filter((e) => !hiddenIds.has(e.id)) : serverEntries;
  return {
    entries: extra.length ? [...shown, ...extra.map((u) => u.entry)] : shown,
    statusById: new Map(extra.map((u) => [u.entry.id, u.status])),
  };
}

// The home screen's header (spend, budget, days left, pip bar) and entry list.
// HomeEntriesSkeleton is the <Suspense> fallback while entries stream in.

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
  entries: serverEntries,
  budget,
  user,
  localToday,
  selectedId,
  onSelect,
  onEditOpen,
  onDelete,
  unsaved = NO_UNSAVED,
  onRetry,
  onDiscard,
  hiddenIds = NONE_HIDDEN,
}: {
  /** This device's entries the server hasn't confirmed. Keep it referentially stable. */
  unsaved?: UnsavedEntry[];
  /** Server entries being deleted: left out of the list and the total. */
  hiddenIds?: ReadonlySet<string>;
  onRetry?: (id: string) => void;
  onDiscard?: (id: string) => void;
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
  const merged = useMemo(
    () => mergeUnsaved(serverEntries, unsaved, hiddenIds),
    [serverEntries, unsaved, hiddenIds],
  );
  const { entries, statusById } = merged;
  const rowCount = entries.length;

  // Clear selectedId when revalidation removes the entry
  useEffect(() => {
    if (selectedId && !entries.find((e) => e.id === selectedId)) {
      onSelect(null);
    }
  }, [entries, selectedId, onSelect]);

  // Auto-scroll entry list to bottom when rows are added or removed
  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [rowCount]);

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
              <span style={{ color: overBudget ? colors.danger : colors.text }}>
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
                onDelete={() =>
                  statusById.get(entry.id) === "failed"
                    ? onDiscard?.(entry.id)
                    : onDelete(entry.id)
                }
                status={statusById.get(entry.id)}
                onRetry={() => onRetry?.(entry.id)}
                selectable={statusById.get(entry.id) !== "pending"}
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
