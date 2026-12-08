import { fireEvent, render, screen } from "@testing-library/react";
import { WeekStartSelect } from "./WeekStartSelect";

describe("WeekStartSelect", () => {
  it("shows the chosen day and posts it in the form's week_start_day field", () => {
    const { container } = render(<WeekStartSelect value={1} onChange={jest.fn()} />);
    expect(screen.getByText("MONDAY")).toBeTruthy();
    const field = container.querySelector('input[name="week_start_day"]') as HTMLInputElement;
    expect(field.type).toBe("hidden");
    expect(field.value).toBe("1");
  });

  it("opens a list of the 7 days, with the chosen one highlighted", () => {
    render(<WeekStartSelect value={1} onChange={jest.fn()} />);
    expect(screen.queryByText("SATURDAY")).toBeNull();
    fireEvent.click(screen.getByText("▼"));
    for (const d of ["SUNDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"]) {
      expect(screen.getByText(d)).toBeTruthy();
    }
    const chosen = screen.getAllByText("MONDAY")[1]; // [0] is the closed control
    expect(chosen.style.color).toBe("rgb(170, 204, 255)"); // colors.selectedText
  });

  it("picking a day calls onChange with its index and closes the list", () => {
    const onChange = jest.fn();
    render(<WeekStartSelect value={0} onChange={onChange} />);
    fireEvent.click(screen.getByText("▼"));
    fireEvent.click(screen.getByText("WEDNESDAY"));
    expect(onChange).toHaveBeenCalledWith(3);
    expect(screen.queryByText("WEDNESDAY")).toBeNull();
  });
});
