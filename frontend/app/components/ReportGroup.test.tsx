import { render, screen } from "@testing-library/react";
import { ReportGroup } from "./ReportGroup";
import type { ReportEntry } from "~/types/api";

const entries: ReportEntry[] = [
  { id: "a", amount: 12.5, type: "expense", memo: "groceries", date: "2026-12-01" },
  { id: "b", amount: 3, type: "credit", memo: "refund", date: "2026-12-31" },
];

describe("ReportGroup", () => {
  it("shows the label, the net total and every entry", () => {
    render(<ReportGroup label="DEC 2026" netSpent={9.5} entries={entries} />);
    expect(screen.getByText(/DEC 2026/)).toBeTruthy();
    expect(screen.getByText("$9.50")).toBeTruthy();
    expect(screen.getByText("groceries")).toBeTruthy();
    expect(screen.getByText("refund")).toBeTruthy();
  });
});
