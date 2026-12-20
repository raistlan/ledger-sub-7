import type { WeekStartDay } from "~/types/api";

export function getWeekStart(d: Date, startDay: WeekStartDay = 0): Date {
  const dayIndex = d.getDay(); // 0=Sunday, matches Python's current_day_index
  // +7 is REQUIRED: JS % returns negative for negative inputs (unlike Python %)
  // e.g. startDay=1 (Monday), today=Sunday (0): (0 - 1 + 7) % 7 = 6 ✓
  //      without +7: (0 - 1) % 7 = -1 ✗
  const daysSinceStart = (dayIndex - startDay + 7) % 7;
  const result = new Date(d);
  result.setDate(d.getDate() - daysSinceStart);
  return result;
}

export function getWeekEnd(d: Date, startDay: WeekStartDay = 0): Date {
  const start = getWeekStart(d, startDay);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return end;
}

export function isSameWeek(isoA: string, isoB: string, startDay: WeekStartDay): boolean {
  const weekOf = (iso: string) => toISODate(getWeekStart(new Date(iso + "T12:00:00"), startDay));
  return weekOf(isoA) === weekOf(isoB);
}

export function getDaysLeft(today: Date, startDay: WeekStartDay = 0): number {
  // Accepts date as parameter — do NOT call new Date() internally (SSR returns UTC not local time)
  const weekEnd = getWeekEnd(today, startDay);
  const ms = weekEnd.getTime() - today.getTime();
  return Math.max(0, Math.ceil(ms / (1000 * 60 * 60 * 24)));
}

export function formatWeekLabel(start: Date): string {
  const months = [
    "JAN",
    "FEB",
    "MAR",
    "APR",
    "MAY",
    "JUN",
    "JUL",
    "AUG",
    "SEP",
    "OCT",
    "NOV",
    "DEC",
  ];
  return `WK OF ${months[start.getMonth()]} ${String(start.getDate()).padStart(2, "0")}`;
}

/**
 * The status bar's "WK OF MMM DD" for a YYYY-MM-DD date and the user's week
 * start day. "" when either isn't known: the date in the server render (see
 * hooks/useLocalToday), the start day on pages that load no user.
 */
export function weekLabelFor(todayIso: string, startDay: WeekStartDay | null): string {
  if (!todayIso || startDay === null) return "";
  return formatWeekLabel(getWeekStart(new Date(todayIso + "T12:00:00"), startDay));
}

/**
 * The loader's date (YYYY-MM-DD, from the localDate cookie) from the matched
 * routes' loader data, or "" if no route returned one. Lets the server render
 * the same date the browser will show.
 */
export function todayFromLoaderData(datas: unknown[]): string {
  for (const data of [...datas].reverse()) {
    if (typeof data !== "object" || data === null || !("today" in data)) continue;
    const today = data.today;
    if (typeof today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(today)) return today;
  }
  return "";
}

/**
 * The user's week_start_day from the matched routes' loader data (useMatches),
 * or null if no route loaded a user. Home, reports and settings load one, so
 * the status bar needs no request of its own.
 */
export function weekStartFromLoaderData(datas: unknown[]): WeekStartDay | null {
  for (const data of [...datas].reverse()) {
    if (typeof data !== "object" || data === null || !("user" in data)) continue;
    const day = (data.user as { week_start_day?: unknown } | null)?.week_start_day;
    return typeof day === "number" && Number.isInteger(day) && day >= 0 && day <= 6 ? (day as WeekStartDay) : null;
  }
  return null;
}

export function formatDayLabel(d: Date): string {
  const days = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  return `${days[d.getDay()]} ${String(d.getDate()).padStart(2, "0")}`;
}

export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
