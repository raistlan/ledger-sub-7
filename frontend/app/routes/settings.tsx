import { useState } from "react";
import { redirect, useSubmit } from "react-router";
import { TitleBar } from "~/components/TitleBar";
import { WeekStartSelect } from "~/components/WeekStartSelect";
import type { Route } from "./+types/settings";
import { colors, font, raisedBorder, sunkenBorder } from "~/utils/win95";
import { W95Btn } from "~/components/W95Btn";
import { ApiClient, getLocalDateFromCookie } from "~/lib/api.server";
import { toISODate } from "~/utils/weeks";
import type { User, Budget } from "~/types/api";
export { SessionExpiredBoundary as ErrorBoundary } from "~/components/SessionExpiredBoundary";

export function meta() {
  return [{ title: "L₇ — Settings" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const cookie = request.headers.get("Cookie") ?? "";
  const api = new ApiClient(cookie);
  const [user, budget] = await Promise.all([
    api.get<User>("/auth/me"),
    api.get<Budget>("/budget"),
  ]);
  // today: for the status bar's server-rendered week label (root.tsx).
  return { user, budget, today: toISODate(getLocalDateFromCookie(cookie)) };
}

export async function action({ request }: Route.ActionArgs) {
  const api = new ApiClient(request.headers.get("Cookie") ?? "");
  const formData = await request.formData();
  const intent = formData.get("intent");
  if (typeof intent !== "string") return { ok: false };

  if (intent === "save") {
    const rawAmount = formData.get("weekly_amount");
    const rawStartDay = formData.get("week_start_day");
    if (typeof rawAmount !== "string" || typeof rawStartDay !== "string")
      return { ok: false };
    const weeklyAmount = parseFloat(rawAmount);
    const weekStartDay = parseInt(rawStartDay, 10);
    if (isNaN(weeklyAmount) || isNaN(weekStartDay)) return { ok: false };

    await Promise.all([
      api.put("/budget", { weekly_amount: weeklyAmount }),
      api.patch("/auth/me", { week_start_day: weekStartDay }),
    ]);

    // Navigate to home so the week boundary re-calculates with the new start day
    throw redirect("/");
  }

  return { ok: false };
}

export default function SettingsPage({ loaderData }: Route.ComponentProps) {
  const { user, budget } = loaderData;
  const submit = useSubmit();

  const [budgetValue, setBudgetValue] = useState(String(budget.weekly_amount));
  const [weekStart, setWeekStart] = useState(user.week_start_day);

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
    >
      <TitleBar title="SETTINGS" />

      {/* Settings form */}
      <form
        method="post"
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "20px 14px",
          display: "flex",
          flexDirection: "column",
          gap: 28,
        }}
      >
        <input type="hidden" name="intent" value="save" />

        {/* WEEKLY BUDGET */}
        <div>
          <label
            style={{
              display: "block",
              color: colors.textMuted,
              fontSize: 16,
              letterSpacing: "0.1em",
              marginBottom: 6,
            }}
          >
            WEEKLY BUDGET
          </label>
          <div style={{ display: "flex", alignItems: "center" }}>
            <span
              style={{
                color: colors.textMuted,
                fontSize: 24,
                marginRight: 4,
                lineHeight: 1,
              }}
            >
              $
            </span>
            <input
              type="number"
              name="weekly_amount"
              value={budgetValue}
              onChange={(e) => setBudgetValue(e.target.value)}
              min="0.01"
              step="0.01"
              style={{
                ...sunkenBorder,
                backgroundColor: colors.screen,
                color: colors.text,
                fontFamily: font,
                fontSize: 26,
                padding: "8px 12px",
                outline: "none",
                width: "100%",
                boxSizing: "border-box",
              }}
            />
          </div>
          <div
            style={{
              color: colors.textDim,
              fontSize: 15,
              marginTop: 6,
              letterSpacing: "0.02em",
            }}
          >
            Changing this affects all historical calculations
          </div>
        </div>

        {/* WEEK STARTS ON */}
        <WeekStartSelect value={weekStart} onChange={setWeekStart} />

        {/* Save Button */}
        <W95Btn type="submit" fullWidth style={{ fontSize: 20 }}>
          [ SAVE SETTINGS ]
        </W95Btn>

        {/* Divider */}
        <div style={{ borderTop: `1px solid ${colors.borderDark}` }} />

        {/* LOG OUT */}
        <button
          type="button"
          onClick={() =>
            submit(new FormData(), { method: "post", action: "/logout" })
          }
          style={{
            ...raisedBorder(false),
            backgroundColor: colors.dangerBg,
            color: colors.dangerMuted,
            fontFamily: font,
            fontSize: 20,
            padding: "8px 16px",
            cursor: "pointer",
            userSelect: "none",
            outline: "none",
            width: "100%",
            letterSpacing: "0.04em",
          }}
        >
          [ LOG OUT ]
        </button>

        {/* App version */}
        <div
          style={{
            color: colors.textDim,
            fontSize: 15,
            textAlign: "center",
            letterSpacing: "0.06em",
            marginTop: "auto",
          }}
        >
          L₇ LEDGER SUB 7 • VER 1.0.0
        </div>
      </form>
    </div>
  );
}
