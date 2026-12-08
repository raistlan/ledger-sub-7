import type { WeekStartDay } from "~/types/api";
import { getWeekStart, getWeekEnd, toISODate } from "~/utils/weeks";

// The reports screen's ranges, as start/end dates (YYYY-MM-DD). Months and
// the year are grouped by week. Tests: reportRange.test.ts

export type Range =
  | "THIS WEEK"
  | "LAST WEEK"
  | "THIS MONTH"
  | "LAST MONTH"
  | "THIS YEAR";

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

  if (range === "THIS YEAR") {
    const start = new Date(today.getFullYear(), 0, 1);
    const end = new Date(today.getFullYear(), 11, 31);
    return { start: toISODate(start), end: toISODate(end), groupBy: "week" };
  }

  return { start: toISODate(weekStart), end: toISODate(weekEnd) };
}
