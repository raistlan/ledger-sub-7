// Characterization tests: computeRange as it was in routes/reports.tsx.
import { computeRange } from "./reportRange";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);

describe("computeRange: weeks", () => {
  it("THIS WEEK runs from the week's start day to 6 days later", () => {
    const wed = day(2026, 12, 9);
    expect(computeRange("THIS WEEK", wed, 0)).toEqual({ start: "2026-12-06", end: "2026-12-12" });
    expect(computeRange("THIS WEEK", wed, 1)).toEqual({ start: "2026-12-07", end: "2026-12-13" });
  });

  it("THIS WEEK on the start day itself starts that day", () => {
    expect(computeRange("THIS WEEK", day(2026, 12, 6), 0)).toEqual({ start: "2026-12-06", end: "2026-12-12" });
  });

  it("LAST WEEK is the 7 days before this week", () => {
    expect(computeRange("LAST WEEK", day(2026, 12, 9), 0)).toEqual({ start: "2026-11-29", end: "2026-12-05" });
    expect(computeRange("LAST WEEK", day(2026, 12, 9), 1)).toEqual({ start: "2026-11-30", end: "2026-12-06" });
  });

  it("LAST WEEK across a month and a year boundary", () => {
    expect(computeRange("LAST WEEK", day(2026, 12, 2), 0)).toEqual({ start: "2026-11-22", end: "2026-11-28" });
    expect(computeRange("LAST WEEK", day(2027, 1, 2), 0)).toEqual({ start: "2026-12-20", end: "2026-12-26" });
  });
});

describe("computeRange: months by week, years by month", () => {
  it("THIS MONTH and LAST MONTH are whole calendar months", () => {
    expect(computeRange("THIS MONTH", day(2026, 12, 9), 0)).toEqual({ start: "2026-12-01", end: "2026-12-31", groupBy: "week" });
    expect(computeRange("LAST MONTH", day(2026, 12, 9), 0)).toEqual({ start: "2026-11-01", end: "2026-11-30", groupBy: "week" });
  });

  it("LAST MONTH in January is the previous December", () => {
    expect(computeRange("LAST MONTH", day(2027, 1, 15), 0)).toEqual({ start: "2026-12-01", end: "2026-12-31", groupBy: "week" });
  });

  it("February has 28 or 29 days", () => {
    expect(computeRange("LAST MONTH", day(2027, 3, 10), 0).end).toBe("2027-02-28");
    expect(computeRange("LAST MONTH", day(2028, 3, 10), 0).end).toBe("2028-02-29");
  });

  it("THIS YEAR is January 1 to December 31, by month", () => {
    expect(computeRange("THIS YEAR", day(2026, 12, 9), 1)).toEqual({ start: "2026-01-01", end: "2026-12-31", groupBy: "month" });
  });

  it("LAST YEAR is the whole previous year, by month", () => {
    expect(computeRange("LAST YEAR", day(2027, 1, 1), 1)).toEqual({ start: "2026-01-01", end: "2026-12-31", groupBy: "month" });
  });
});
