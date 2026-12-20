import { fireEvent, render, screen } from "@testing-library/react";
import { HomeEntriesSection, HomeEntriesSkeleton, type UnsavedEntry } from "./HomeEntries";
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

  it("shows nothing as selected when the selected entry is gone", () => {
    renderSection([entry("e1", 5, "expense")], "gone");
    expect(screen.queryByText("EDIT")).toBeNull();
    expect(screen.queryByText("DEL")).toBeNull();
  });

  it("DEL clears the selection, so a row that comes back isn't selected", () => {
    const handlers = renderSection([entry("e1", 5, "expense")], "e1");
    fireEvent.click(screen.getByText("DEL"));
    expect(handlers.onSelect).toHaveBeenCalledWith(null);
  });
});

describe("HomeEntriesSection: unsaved entries", () => {
  function renderUnsaved(entries: Entry[], unsaved: UnsavedEntry[], selectedId: string | null = null) {
    const handlers = {
      onSelect: jest.fn(),
      onEditOpen: jest.fn(),
      onDelete: jest.fn(),
      onRetry: jest.fn(),
      onDiscard: jest.fn(),
    };
    render(
      <HomeEntriesSection
        entries={entries}
        budget={budget}
        user={user}
        localToday={TODAY}
        selectedId={selectedId}
        unsaved={unsaved}
        {...handlers}
      />,
    );
    return handlers;
  }

  it("lists a pending entry with ··· in place of its day, and counts it in the total", () => {
    renderUnsaved([entry("e1", 10, "expense")], [{ entry: entry("p1", 5, "expense", "tea"), status: "pending" }]);
    expect(screen.getByText("tea")).toBeTruthy();
    expect(screen.getByText("···")).toBeTruthy();
    expect(screen.getByText(/\$15\.00/)).toBeTruthy();
  });

  it("shows an entry once when the server already has it", () => {
    renderUnsaved([entry("e1", 10, "expense", "lunch")], [{ entry: entry("e1", 10, "expense", "lunch"), status: "pending" }]);
    expect(screen.getAllByText("lunch")).toHaveLength(1);
    expect(screen.queryByText("···")).toBeNull();
  });

  it("marks a failed entry ERR; selected, it offers RETRY, and DEL discards it", () => {
    const handlers = renderUnsaved([], [{ entry: entry("f1", 5, "expense"), status: "failed" }], "f1");
    expect(screen.getByText("ERR")).toBeTruthy();
    expect(screen.queryByText("EDIT")).toBeNull();
    fireEvent.click(screen.getByText("RETRY"));
    expect(handlers.onRetry).toHaveBeenCalledWith("f1");
    fireEvent.click(screen.getByText("DEL"));
    expect(handlers.onDiscard).toHaveBeenCalledWith("f1");
    expect(handlers.onDelete).not.toHaveBeenCalled();
  });

  it("doesn't let a pending entry be selected", () => {
    const handlers = renderUnsaved([], [{ entry: entry("p1", 5, "expense", "tea"), status: "pending" }]);
    fireEvent.click(screen.getByText("tea"));
    expect(handlers.onSelect).not.toHaveBeenCalled();
  });
});

describe("HomeEntriesSection: rows being deleted", () => {
  function renderHidden(entries: Entry[], hiddenIds: Set<string>, selectedId: string | null = null) {
    const onSelect = jest.fn();
    render(
      <HomeEntriesSection
        entries={entries}
        budget={budget}
        user={user}
        localToday={TODAY}
        selectedId={selectedId}
        hiddenIds={hiddenIds}
        onSelect={onSelect}
        onEditOpen={jest.fn()}
        onDelete={jest.fn()}
      />,
    );
    return { onSelect };
  }

  it("leaves hidden entries out of the list and the total", () => {
    renderHidden([entry("e1", 10, "expense", "lunch"), entry("e2", 5, "expense", "tea")], new Set(["e2"]));
    expect(screen.getByText("lunch")).toBeTruthy();
    expect(screen.queryByText("tea")).toBeNull();
    expect(screen.getByText("10%")).toBeTruthy();
  });

  it("offers no actions for a selected entry that was hidden", () => {
    renderHidden([entry("e1", 10, "expense")], new Set(["e1"]), "e1");
    expect(screen.queryByText("DEL")).toBeNull();
  });
});

describe("HomeEntriesSection: scrolling", () => {
  // jsdom has no layout: give every element a height, and record scrollTop.
  let scrolls: number[];
  beforeEach(() => {
    scrolls = [];
    jest.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(500);
    jest.spyOn(Element.prototype, "scrollTop", "set").mockImplementation((v) => void scrolls.push(v));
  });
  afterEach(() => jest.restoreAllMocks());

  const section = (entries: Entry[], selectedId: string | null = null) => (
    <HomeEntriesSection
      entries={entries}
      budget={budget}
      user={user}
      localToday={TODAY}
      selectedId={selectedId}
      onSelect={jest.fn()}
      onEditOpen={jest.fn()}
      onDelete={jest.fn()}
    />
  );

  it("scrolls to the end on load and when the number of rows changes, not on other renders", () => {
    const e1 = entry("e1", 1, "expense");
    const e2 = entry("e2", 2, "expense");
    const { rerender } = render(section([e1]));
    expect(scrolls).toEqual([500]);
    rerender(section([{ ...e1, amount: 9 }], "e1"));
    expect(scrolls).toEqual([500]);
    rerender(section([e1, e2]));
    expect(scrolls).toEqual([500, 500]);
    rerender(section([e2]));
    expect(scrolls).toEqual([500, 500, 500]);
  });
});
