import type { WeekStartDay } from "~/types/api";
import { getWeekStart, getWeekEnd, toISODate } from "~/utils/weeks";

// The reports screen's ranges, as start/end dates (YYYY-MM-DD). Months are
// grouped by week, years by month. Tests: reportRange.test.ts

export type Range =
  | "THIS WEEK"
  | "LAST WEEK"
  | "THIS MONTH"
  | "LAST MONTH"
  | "THIS YEAR"
  | "LAST YEAR";

export function computeRange(
  range: Range,
  today: Date,
  startDay: WeekStartDay,
): { start: string; end: string; groupBy?: string } {
  const weekStart = getWeekStart(today, startDay);
  const weekEnd = getWeekEnd(today, startDay);

  if (range === "THIS WEEK")
    return { start: toISODate(weekStart), end: toISODate(weekEnd) };

  if (range === "LAST WEEK") {
    const lastWeekEnd = new Date(weekStart);
    lastWeekEnd.setDate(lastWeekEnd.getDate() - 1);
    const lastWeekStart = getWeekStart(lastWeekEnd, startDay);
    return { start: toISODate(lastWeekStart), end: toISODate(lastWeekEnd) };
  }

  if (range === "THIS MONTH") {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    const end = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    return { start: toISODate(start), end: toISODate(end), groupBy: "week" };
  }

  if (range === "LAST MONTH") {
    const start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const end = new Date(today.getFullYear(), today.getMonth(), 0);
    return { start: toISODate(start), end: toISODate(end), groupBy: "week" };
  }

  if (range === "THIS YEAR" || range === "LAST YEAR") {
    const year = today.getFullYear() - (range === "LAST YEAR" ? 1 : 0);
    const start = new Date(year, 0, 1);
    const end = new Date(year, 11, 31);
    return { start: toISODate(start), end: toISODate(end), groupBy: "month" };
  }

  return { start: toISODate(weekStart), end: toISODate(weekEnd) };
}
