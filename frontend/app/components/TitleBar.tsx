import { useNavigate } from "react-router";
import { colors, font, raisedBorder } from "~/utils/win95";

// The title bar of a full-screen page (reports, settings): a ◄ button back
// home, then the page title.

export function TitleBar({ title }: { title: string }) {
  const navigate = useNavigate();
  return (
    <div
      style={{
        backgroundColor: colors.titleBar,
        padding: "6px 12px",
        display: "flex",
        alignItems: "center",
        gap: 10,
        flexShrink: 0,
      }}
    >
      <button
        onClick={() => navigate("/")}
        style={{
          ...raisedBorder(),
          backgroundColor: colors.surface,
          color: colors.text,
          fontFamily: font,
          fontSize: 18,
          padding: "3px 12px",
          cursor: "pointer",
          outline: "none",
        }}
      >
        ◄
      </button>
      <span
        style={{ color: colors.titleBarText, fontSize: 24, letterSpacing: "0.06em" }}
      >
        {title}
      </span>
    </div>
  );
}
