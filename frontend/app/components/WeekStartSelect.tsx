import { useState } from "react";
import { colors, font, raisedBorder } from "~/utils/win95";
import type { WeekStartDay } from "~/types/api";

// Settings' WEEK STARTS ON dropdown. It posts the chosen day in the form's
// hidden week_start_day field. A menu, not a dialog, so it keeps its own
// boolean (CLAUDE.md).

const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export function WeekStartSelect({
  value,
  onChange,
}: {
  value: WeekStartDay;
  onChange: (day: WeekStartDay) => void;
}) {
  const [dropdownOpen, setDropdownOpen] = useState(false);

  return (
    <div style={{ position: "relative" }}>
      <label
        style={{
          display: "block",
          color: colors.textMuted,
          fontSize: 16,
          letterSpacing: "0.1em",
          marginBottom: 6,
        }}
      >
        WEEK STARTS ON
      </label>
      <input type="hidden" name="week_start_day" value={value} />
      <div
        onClick={() => setDropdownOpen((d) => !d)}
        style={{
          ...raisedBorder(),
          backgroundColor: colors.surface,
          color: colors.text,
          fontFamily: font,
          fontSize: 22,
          padding: "8px 12px",
          cursor: "pointer",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          userSelect: "none",
        }}
      >
        <span>{DAYS[value].toUpperCase()}</span>
        <span style={{ color: colors.textMuted, fontSize: 18 }}>▼</span>
      </div>

      {dropdownOpen && (
        <div
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            right: 0,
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
          {DAYS.map((day, idx) => (
            <div
              key={day}
              onClick={() => {
                onChange(idx as WeekStartDay);
                setDropdownOpen(false);
              }}
              style={{
                color: idx === value ? colors.selectedText : colors.text,
                fontSize: 20,
                padding: "8px 12px",
                cursor: "pointer",
                backgroundColor:
                  idx === value ? colors.selectedBg : "transparent",
                borderBottom: `1px solid ${colors.borderDark}`,
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLDivElement).style.backgroundColor =
                  colors.titleBar;
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLDivElement).style.backgroundColor =
                  idx === value ? colors.selectedBg : "transparent";
              }}
            >
              {day.toUpperCase()}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
