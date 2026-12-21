import { ReportEntryRow } from "~/components/EntryRow";
import type { ReportEntry } from "~/types/api";
import { fmt } from "~/utils/fmt";
import { colors } from "~/utils/win95";

// One week or month on the reports screen: a separator row, then its entries.
export function ReportGroup({
  label,
  netSpent,
  entries,
}: {
  label: string;
  netSpent: number;
  entries: ReportEntry[];
}) {
  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          padding: "6px 10px",
          color: colors.textMuted,
          fontSize: 16,
          letterSpacing: "0.06em",
          borderTop: `1px solid ${colors.borderDark}`,
          borderBottom: `1px solid ${colors.borderDark}`,
          backgroundColor: colors.surfaceAlt,
          gap: 8,
        }}
      >
        <span>── {label}</span>
        <span style={{ flex: 1 }} />
        <span>${fmt(netSpent)}</span>
        <span>──</span>
      </div>
      {entries.map((entry) => (
        <ReportEntryRow key={entry.id} entry={entry} />
      ))}
    </div>
  );
}
