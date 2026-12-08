import { colors, font } from "~/utils/win95";

// The home screen's ⋮ button and its menu (reports, settings, log out). The
// page closes it on any click outside, so clicks here stop propagating.
// A dropdown, not a dialog: it keeps its own boolean (CLAUDE.md).

export function KebabMenu({
  open,
  onToggle,
  onNavigate,
  onLogout,
}: {
  open: boolean;
  onToggle: () => void;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}) {
  return (
    <>
      <button
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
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
      {open && (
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
                onNavigate(item.path);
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
                  colors.titleBar;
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
            onClick={onLogout}
            style={{
              color: colors.dangerMuted,
              fontSize: 20,
              padding: "8px 14px",
              cursor: "pointer",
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
            LOG OUT
          </div>
        </div>
      )}
    </>
  );
}
