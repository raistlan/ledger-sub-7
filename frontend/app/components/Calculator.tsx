import { useEffect, useRef } from "react";
import { colors, font, raisedBorder, sunkenBorder } from "~/utils/win95";
import { W95Btn } from "~/components/W95Btn";

// The home screen's calculator: entry type toggle, display and keypad, or the
// memo step. Presentational: the logic is hooks/useCalculatorEntry.ts.

const KEYS = [
  ["7", "8", "9", "/"],
  ["4", "5", "6", "x"],
  ["1", "2", "3", "-"],
  ["0", ".", "BS", "+"],
  ["MEMO", "="],
];

export function Calculator({
  display,
  entryType,
  onTypeChange,
  onKey,
  showMemo,
  pendingExpr,
  memoText,
  onMemoChange,
  onSaveMemo,
  onCancelMemo,
}: {
  display: string;
  entryType: "expense" | "credit";
  onTypeChange: (type: "expense" | "credit") => void;
  onKey: (key: string) => void;
  showMemo: boolean;
  pendingExpr: string;
  memoText: string;
  onMemoChange: (text: string) => void;
  onSaveMemo: () => void;
  onCancelMemo: () => void;
}) {
  const memoRef = useRef<HTMLInputElement>(null);

  // Auto-focus memo input
  useEffect(() => {
    if (showMemo && memoRef.current) {
      memoRef.current.focus();
    }
  }, [showMemo]);

  return (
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
              onClick={() => onTypeChange("expense")}
              style={{ fontSize: 15, padding: "4px 8px", flex: 1 }}
            >
              {entryType === "expense" ? "▼ EXPENSE" : "  EXPENSE"}
            </W95Btn>
            <W95Btn
              active={entryType === "credit"}
              onClick={() => onTypeChange("credit")}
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
              backgroundColor: colors.screen,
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
                      onClick={() => onKey(key)}
                      style={{
                        ...raisedBorder(false),
                        flex: isDouble ? 2 : 1,
                        height: 52,
                        backgroundColor: isEq ? colors.keyAccent : colors.surface,
                        color: isEq ? colors.keyAccentText : colors.text,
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
            onChange={(e) => onMemoChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onSaveMemo();
            }}
            placeholder="enter memo..."
            style={{
              ...sunkenBorder,
              backgroundColor: colors.screen,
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
              onClick={onCancelMemo}
              style={{ flex: 1, fontSize: 17 }}
            >
              CANCEL
            </W95Btn>
            <W95Btn
              onClick={onSaveMemo}
              style={{ flex: 2, fontSize: 17 }}
            >
              SAVE MEMO
            </W95Btn>
          </div>
        </div>
      )}
    </div>
  );
}
