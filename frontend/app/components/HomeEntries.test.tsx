import { fireEvent, render, screen } from "@testing-library/react";
import { HomeEntriesSection, HomeEntriesSkeleton } from "./HomeEntries";
import type { Budget, Entry, User } from "~/types/api";

const budget: Budget = { id: "b1", name: "Weekly", weekly_amount: 100 };
const user: User = { id: "u1", email: "a@example.com", name: "A", week_start_day: 0 };
const TODAY = "2030-01-02";

const entry = (id: string, amount: number, type: "expense" | "credit", memo: string | null = null): Entry => ({
  id,
  budget_id: "b1",
  amount,
  type,
  memo,
  date: TODAY,
});

function renderSection(entries: Entry[], selectedId: string | null = null) {
  const handlers = { onSelect: jest.fn(), onEditOpen: jest.fn(), onDelete: jest.fn() };
  render(
    <HomeEntriesSection
      entries={entries}
      budget={budget}
      user={user}
      localToday={TODAY}
      selectedId={selectedId}
      {...handlers}
    />,
  );
  return handlers;
}

describe("HomeEntriesSkeleton", () => {
  it("shows the budget header with placeholders while entries load", () => {
    render(<HomeEntriesSkeleton budget={budget} user={user} localToday={TODAY} />);
    expect(screen.getByText(/\$---\.--/)).toBeTruthy();
    expect(screen.getByText("--%")).toBeTruthy();
    expect(screen.getByText(/DAYS LEFT/)).toBeTruthy();
    expect(screen.getByText("LOADING...")).toBeTruthy();
  });
});

describe("HomeEntriesSection", () => {
  it("shows net spend as a share of the budget", () => {
    renderSection([entry("e1", 30, "expense"), entry("e2", 10, "credit")]);
    expect(screen.getByText("20%")).toBeTruthy();
  });

  it("marks the percentage in the danger color when over budget", () => {
    renderSection([entry("e1", 150, "expense")]);
    expect(screen.getByText("150%").style.color).toBe("rgb(204, 68, 68)"); // colors.danger
  });

  it("says so when there are no entries", () => {
    renderSection([]);
    expect(screen.getByText("NO ENTRIES THIS WEEK")).toBeTruthy();
  });

  it("selects an entry on click", () => {
    const first = renderSection([entry("e1", 5, "expense", "coffee")]);
    fireEvent.click(screen.getByText("coffee"));
    expect(first.onSelect).toHaveBeenCalledWith("e1");
  });

  it("a selected entry offers EDIT and DEL", () => {
    const e1 = entry("e1", 5, "expense", "coffee");
    const handlers = renderSection([e1], "e1");
    fireEvent.click(screen.getByText("EDIT"));
    // The section passes the entry with the dateLabel it adds for display.
    expect(handlers.onEditOpen).toHaveBeenCalledWith({ ...e1, dateLabel: "WED 02" });
    fireEvent.click(screen.getByText("DEL"));
    expect(handlers.onDelete).toHaveBeenCalledWith("e1");
    fireEvent.click(screen.getByText("coffee"));
    expect(handlers.onSelect).toHaveBeenCalledWith(null);
  });

  it("clears a selection whose entry is gone", () => {
    const handlers = renderSection([entry("e1", 5, "expense")], "gone");
    expect(handlers.onSelect).toHaveBeenCalledWith(null);
  });
});
