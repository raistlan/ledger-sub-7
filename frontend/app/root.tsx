import { useEffect } from "react";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Navigate,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLocation,
  useMatches,
} from "react-router";

import type { Route } from "./+types/root";
import "./app.css";
import "./styles/fonts.css";
import { colors, font, raisedBorder, sunkenBorder, crtOverlay } from "~/utils/win95";
import { localDate } from "~/utils/localDate";
import { toISODate, todayFromLoaderData, weekLabelFor, weekStartFromLoaderData } from "~/utils/weeks";
import { useLastNonEmpty } from "~/hooks/useLastNonEmpty";
import { useLocalToday } from "~/hooks/useLocalToday";
import { useUnsentCount } from "~/hooks/useEntryOutbox";

export const links: Route.LinksFunction = () => [
  {
    rel: "preload",
    href: "/fonts/VT323-Regular.woff2",
    as: "font",
    type: "font/woff2",
    crossOrigin: "anonymous",
  },
  { rel: "manifest", href: "/manifest.json" },
  { rel: "icon", href: "/icons/icon-192.png" },
];

export function Layout({ children }: { children: React.ReactNode }) {
  // The week starts on the user's week start day, and the server renders it
  // with the loader's date (both from the page's loader data), so hydration
  // shows the same label. It keeps the last label while a page has none.
  const datas = useMatches().map((m) => m.loaderData);
  const today = useLocalToday(todayFromLoaderData(datas));
  const unsent = useUnsentCount();
  const weekLabel = useLastNonEmpty(weekLabelFor(today, weekStartFromLoaderData(datas)));

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        {/* viewport-fit=cover makes env(safe-area-inset-*) report real values so
            the shell can keep content clear of the Android gesture bar / iOS home
            indicator. It MUST ship with the insets in app.css — on its own it
            extends the viewport under system UI and makes clipping worse. */}
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />
        <meta name="theme-color" content={colors.surface} />
        <Meta />
        <Links />
      </head>
      <body style={{ margin: 0, fontFamily: font, fontSize: 20 }}>
        <div className="app-outer">
          {/* Ambient desktop grid — desktop only */}
          <div className="desktop-bg" aria-hidden="true" />

          {/* Win95 application window */}
          <div className="app-panel" style={{ backgroundColor: colors.surface }}>
            {/* Title bar — desktop only */}
            <div
              className="desktop-chrome"
              style={{
                backgroundColor: colors.titleBar,
                backgroundImage: `linear-gradient(90deg, ${colors.titleBar} 0%, ${colors.titleBarBright} 50%, ${colors.titleBar} 100%)`,
                padding: "4px 6px",
                justifyContent: "space-between",
                userSelect: "none",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <img
                  src="/icons/icon-512.png"
                  alt="L₇ Logo"
                  width={24}
                  height={24}
                />
                <span
                  style={{
                    color: colors.titleBarText,
                    fontFamily: font,
                    fontSize: 18,
                    letterSpacing: "0.06em",
                  }}
                >
                  LEDGER SUB 7
                </span>
              </div>
              <div style={{ display: "flex", gap: 2 }}>
                {(["_", "□", "✕"] as const).map((btn, i) => (
                  <div
                    key={i}
                    style={{
                      ...raisedBorder(),
                      backgroundColor: colors.surface,
                      width: 20,
                      height: 18,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                      fontFamily: font,
                      fontSize: 13,
                      color: colors.text,
                    }}
                  >
                    {btn}
                  </div>
                ))}
              </div>
            </div>

            {/* Content area — fills remaining height */}
            <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
              {/* CRT scanline overlay */}
              <div
                style={{ ...crtOverlay, position: "fixed", zIndex: 9999 }}
                aria-hidden="true"
              />
              {children}
            </div>

            {/* Status bar — desktop only */}
            <div
              className="desktop-chrome"
              style={{
                backgroundColor: colors.surface,
                borderTop: `2px solid ${colors.borderDark}`,
                padding: "3px 10px",
                gap: 12,
              }}
            >
              <div
                style={{
                  flex: 1,
                  ...sunkenBorder,
                  padding: "1px 6px",
                  color: colors.textMuted,
                  fontFamily: font,
                  fontSize: 14,
                }}
              >
                {unsent > 0 ? (
                  <span style={{ color: colors.danger }}>{unsent} UNSENT</span>
                ) : (
                  "READY"
                )}
              </div>
              <div
                style={{
                  ...sunkenBorder,
                  padding: "1px 6px",
                  color: colors.textMuted,
                  fontFamily: font,
                  fontSize: 14,
                  minWidth: 120,
                  textAlign: "center",
                }}
              >
                {weekLabel || "\u00a0" /* keep the box one line tall */}
              </div>
            </div>
          </div>

          <ScrollRestoration />
          <Scripts />
        </div>
      </body>
    </html>
  );
}

export default function App() {
  useEffect(() => {
    // The one place the browser's clock is read: the cookie is for SSR loaders,
    // the store for render code (hooks/useLocalToday).
    function publishLocalDate() {
      if (document.visibilityState !== "visible") return;
      const iso = toISODate(new Date());
      document.cookie = `localDate=${iso}; path=/; SameSite=Lax`;
      localDate.set(iso);
    }

    publishLocalDate(); // on mount (covers every page load / new tab)
    document.addEventListener("visibilitychange", publishLocalDate);
    return () => document.removeEventListener("visibilitychange", publishLocalDate);
  }, []);

  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const location = useLocation();
  let message = "OOPS!";
  let details = "An unexpected error occurred.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      const redirectTo = encodeURIComponent(
        location.pathname + location.search,
      );
      return <Navigate to={`/login?redirectTo=${redirectTo}`} replace />;
    }
    message = error.status === 404 ? "404 NOT FOUND" : `ERROR ${error.status}`;
    details =
      error.status === 404
        ? "The requested page could not be found."
        : error.statusText || details;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
  }

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: font,
        backgroundColor: colors.bg,
        color: colors.text,
        padding: 20,
        boxSizing: "border-box",
      }}
    >
      <div style={{ fontSize: 48, marginBottom: 16, color: colors.danger }}>
        {message}
      </div>
      <div style={{ fontSize: 20, color: colors.textMuted, textAlign: "center" }}>
        {details}
      </div>
      <a
        href="/"
        style={{
          marginTop: 32,
          color: colors.cyan,
          fontSize: 20,
          textDecoration: "underline",
          fontFamily: font,
        }}
      >
        [ RETURN HOME ]
      </a>
    </div>
  );
}
