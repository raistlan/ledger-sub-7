import type { ISODate } from "~/types/api";

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "DEC 2026" for "2026-12-01". Reads the string: new Date() would parse it as UTC and could shift the month. */
export function formatMonthLabel(iso: ISODate): string {
  const [year, month] = iso.split("-");
  return `${MONTHS[Number(month) - 1]} ${year}`;
}
