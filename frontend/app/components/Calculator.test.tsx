import { fireEvent, render, screen } from "@testing-library/react";
import { Calculator } from "./Calculator";

function renderCalc(overrides: Partial<Parameters<typeof Calculator>[0]> = {}) {
  const props = {
    display: "",
    entryType: "expense" as const,
    onTypeChange: jest.fn(),
    onKey: jest.fn(),
    showMemo: false,
    pendingExpr: "",
    memoText: "",
    onMemoChange: jest.fn(),
    onSaveMemo: jest.fn(),
    onCancelMemo: jest.fn(),
    ...overrides,
  };
  render(<Calculator {...props} />);
  return props;
}

describe("Calculator", () => {
  it("shows 0 for an empty display (besides the 0 key)", () => {
    renderCalc();
    expect(screen.getAllByText("0")).toHaveLength(2);
  });

  it("shows the expression being typed", () => {
    renderCalc({ display: "12+3" });
    expect(screen.getByText("12+3")).toBeTruthy();
  });

  it("calls onKey with the key pressed; DEL sends BS", () => {
    const props = renderCalc({ display: "12" });
    fireEvent.click(screen.getByText("7"));
    fireEvent.click(screen.getByText("="));
    fireEvent.click(screen.getByText("DEL"));
    fireEvent.click(screen.getByText("MEMO"));
    expect((props.onKey as jest.Mock).mock.calls.map((c: string[]) => c[0])).toEqual(["7", "=", "BS", "MEMO"]);
  });

  it("the type toggle calls onTypeChange", () => {
    const props = renderCalc();
    fireEvent.click(screen.getByText(/CREDIT/));
    expect(props.onTypeChange).toHaveBeenCalledWith("credit");
    fireEvent.click(screen.getByText(/EXPENSE/));
    expect(props.onTypeChange).toHaveBeenCalledWith("expense");
  });

  it("memo mode replaces the keypad and focuses the memo input", () => {
    renderCalc({ showMemo: true, pendingExpr: "12+3" });
    expect(screen.queryByText("DEL")).toBeNull();
    expect(screen.getByText(/12\+3/)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByPlaceholderText("enter memo..."));
  });

  it("memo: typing, Enter, SAVE MEMO and CANCEL call their handlers", () => {
    const props = renderCalc({ showMemo: true, pendingExpr: "5" });
    const input = screen.getByPlaceholderText("enter memo...");
    fireEvent.change(input, { target: { value: "lunch" } });
    expect(props.onMemoChange).toHaveBeenCalledWith("lunch");
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(screen.getByText("SAVE MEMO"));
    expect(props.onSaveMemo).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByText("CANCEL"));
    expect(props.onCancelMemo).toHaveBeenCalledTimes(1);
  });
});
