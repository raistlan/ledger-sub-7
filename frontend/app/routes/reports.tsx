import { useState } from "react";
import { useFetcher, useSearchParams } from "react-router";
import { TitleBar } from "~/components/TitleBar";
import { RangeSelector } from "~/components/RangeSelector";
import type { Route } from "./+types/reports";
import { colors, font, sunkenBorder } from "~/utils/win95";
import { fmt } from "~/utils/fmt";
import { getWeekStart, getWeekEnd, toISODate } from "~/utils/weeks";
import { ReportEntryRow } from "~/components/EntryRow";
import { hasExplicitRange, buildSummaryPath } from "~/utils/reportParams";
import { computeRange, type Range } from "~/utils/reportRange";
import { ApiClient, getLocalDateFromCookie } from "~/lib/api.server";
import { useWeekRefresh } from "~/hooks/useWeekRefresh";
import type { User, ReportSummary } from "~/types/api";

export function meta() {
  return [{ title: "L₇ — Reports" }];
}

export async function loader({ request, url }: Route.LoaderArgs) {
  const cookie = request.headers.get("Cookie") ?? "";
  const api = new ApiClient(cookie);
  const params = url.searchParams;

  if (hasExplicitRange(params)) {
    // Both bounds are pinned, so the defaults below are never consulted.
    const [meResult, summaryResult] = await Promise.all([
      api.get<User>("/auth/me"),
      api.get<ReportSummary>(
        buildSummaryPath(params, {
          start: params.get("start")!,
          end: params.get("end")!,
        }),
      ),
    ]);

    return {
      user: meResult,
      summary: summaryResult,
      today: toISODate(getLocalDateFromCookie(cookie)),
    };
  }

  // Sequential: need me first to compute default range
  const today = getLocalDateFromCookie(cookie);
  const user = await api.get<User>("/auth/me");

  const weekStart = getWeekStart(today, user.week_start_day);
  const weekEnd = getWeekEnd(today, user.week_start_day);

  const summary = await api.get<ReportSummary>(
    buildSummaryPath(params, {
      start: toISODate(weekStart),
      end: toISODate(weekEnd),
    }),
  );

  return { user, summary, today: toISODate(today) };
}

export default function ReportsPage({ loaderData }: Route.ComponentProps) {
  const { user, summary, today } = loaderData;

  // useFetcher for range changes prevents out-of-order response race
  const fetcher = useFetcher<typeof loader>();
  const [range, setRange] = useState<Range>("THIS WEEK");

  const activeSummary = fetcher.data?.summary ?? summary;
  const { localToday, stale } = useWeekRefresh(today, user.week_start_day);
  const [searchParams] = useSearchParams();
  const loading = stale && !fetcher.data && !hasExplicitRange(searchParams);
  const todayDate = new Date(localToday + "T12:00:00");

  function handleRangeChange(newRange: Range) {
    setRange(newRange);
    const { start, end, groupBy } = computeRange(
      newRange,
      todayDate,
      user.week_start_day,
    );
    let path = `/reports?start=${start}&end=${end}`;
    if (groupBy) path += `&group_by=${groupBy}`;
    fetcher.load(path);
  }

  const periodLabel = loading ? "---" : `${activeSummary.start} – ${activeSummary.end}`;
  const money = (amount: number) => (loading ? "$---.--" : `$${fmt(amount)}`);
  const hasData = activeSummary.weeks || activeSummary.entries;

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
      <TitleBar title="REPORTS" />

      <RangeSelector range={range} onChange={handleRangeChange} />

      {/* Summary Block */}
      <div
        style={{
          margin: "10px 10px 0",
          ...sunkenBorder,
          backgroundColor: colors.surfaceAlt,
          padding: "10px 12px",
          flexShrink: 0,
        }}
      >
        {[
          { label: "PERIOD", val: periodLabel },
          { label: "SPENT", val: money(activeSummary.total_spent) },
          {
            label: "CREDITS",
            val: money(activeSummary.total_credits),
            color: colors.cyan,
          },
          { label: "NET", val: money(activeSummary.net_spent) },
        ].map((row) => (
          <div
            key={row.label}
            style={{ display: "flex", gap: 8, marginBottom: 4 }}
          >
            <span
              style={{
                color: colors.textMuted,
                fontSize: 18,
                minWidth: 80,
                letterSpacing: "0.04em",
              }}
            >
              {row.label}:
            </span>
            <span style={{ color: row.color ?? colors.text, fontSize: 18 }}>
              {row.val}
            </span>
          </div>
        ))}
      </div>

      {/* Entry List */}
      <div
        style={{ flex: 1, overflowY: "auto", padding: "6px 0", minHeight: 0 }}
      >
        {loading || !hasData ? (
          <div
            style={{
              color: colors.textMuted,
              fontSize: 18,
              padding: "20px 10px",
              textAlign: "center",
            }}
          >
            {loading ? "LOADING..." : "NO ENTRIES FOR THIS PERIOD"}
          </div>
        ) : activeSummary.weeks ? (
          activeSummary.weeks.map((week) => (
            <div key={week.week_start}>
              {/* Week separator */}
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
                <span>── WK OF {week.week_start}</span>
                <span style={{ flex: 1 }} />
                <span>${fmt(week.net_spent)}</span>
                <span>──</span>
              </div>
              {week.entries.map((entry) => (
                <ReportEntryRow key={entry.id} entry={entry} />
              ))}
            </div>
          ))
        ) : (
          activeSummary.entries?.map((entry) => (
            <ReportEntryRow key={entry.id} entry={entry} />
          ))
        )}
      </div>
    </div>
  );
}
