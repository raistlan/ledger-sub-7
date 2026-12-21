import { useState } from "react";
import { colors } from "~/utils/win95";
import { W95Btn } from "~/components/W95Btn";
import type { Range } from "~/utils/reportRange";

// The reports screen's range buttons and the MORE... dropdown. The dropdown
// is a menu, not a dialog, so it keeps its own boolean (CLAUDE.md).

const ranges: Range[] = ["THIS WEEK", "LAST WEEK", "THIS MONTH", "LAST MONTH"];
const moreRanges: Range[] = ["THIS YEAR", "LAST YEAR"];

export function RangeSelector({
  range,
  onChange,
}: {
  range: Range;
  onChange: (range: Range) => void;
}) {
  const [showMoreDropdown, setShowMoreDropdown] = useState(false);

  function pick(r: Range) {
    setShowMoreDropdown(false);
    onChange(r);
  }

  return (
    <div
      style={{
        padding: "10px 10px 8px",
        borderBottom: `1px solid ${colors.borderDark}`,
        flexShrink: 0,
        position: "relative",
      }}
    >
      <div
        style={{
          display: "flex",
          gap: 9,
          overflowX: "auto",
          paddingBottom: 2,
          justifyContent: "space-evenly",
        }}
      >
        {ranges.map((r) => (
          <W95Btn
            key={r}
            active={range === r}
            onClick={() => pick(r)}
            style={{
              fontSize: 15,
              padding: "5px 10px",
              whiteSpace: "nowrap",
              flex: 1,
            }}
          >
            {r}
          </W95Btn>
        ))}
        <W95Btn
          active={showMoreDropdown}
          onClick={() => setShowMoreDropdown((d) => !d)}
          style={{ fontSize: 15, padding: "5px 10px", flex: 1 }}
        >
          MORE...
        </W95Btn>
      </div>

      {showMoreDropdown && (
        <div
          style={{
            position: "absolute",
            top: "100%",
            right: 10,
            backgroundColor: colors.surface,
            borderStyle: "solid",
            borderWidth: 2,
            borderTopColor: colors.borderLight,
            borderLeftColor: colors.borderLight,
            borderBottomColor: colors.borderDark,
            borderRightColor: colors.borderDark,
            zIndex: 200,
            minWidth: 200,
          }}
        >
          {moreRanges.map((r) => (
            <div
              key={r}
              onClick={() => pick(r)}
              style={{
                color: colors.text,
                fontSize: 18,
                padding: "8px 12px",
                cursor: "pointer",
                borderBottom: `1px solid ${colors.borderDark}`,
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLDivElement).style.backgroundColor =
                  colors.titleBar;
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLDivElement).style.backgroundColor =
                  "transparent";
              }}
            >
              {r}
            </div>
          ))}
          <div
            style={{
              color: colors.textDim,
              fontSize: 18,
              padding: "8px 12px",
              cursor: "default",
            }}
          >
            CUSTOM RANGE (SOON)
          </div>
        </div>
      )}
    </div>
  );
}
