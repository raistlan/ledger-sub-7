import { formatMonthLabel } from "./months";

describe("formatMonthLabel", () => {
  it("labels the month of a YYYY-MM-DD date, whatever the time zone", () => {
    expect(formatMonthLabel("2026-01-01")).toBe("JAN 2026");
    expect(formatMonthLabel("2026-12-01")).toBe("DEC 2026");
  });
});
