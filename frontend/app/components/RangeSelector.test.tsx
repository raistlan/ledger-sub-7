import { fireEvent, render, screen } from "@testing-library/react";
import { RangeSelector } from "./RangeSelector";

describe("RangeSelector", () => {
  it("each range button calls onChange with its range", () => {
    const onChange = jest.fn();
    render(<RangeSelector range="THIS WEEK" onChange={onChange} />);
    for (const r of ["THIS WEEK", "LAST WEEK", "THIS MONTH", "LAST MONTH"]) {
      fireEvent.click(screen.getByText(r));
    }
    expect(onChange.mock.calls.map((c) => c[0])).toEqual(["THIS WEEK", "LAST WEEK", "THIS MONTH", "LAST MONTH"]);
  });

  it("MORE... opens the dropdown; THIS YEAR calls onChange and closes it", () => {
    const onChange = jest.fn();
    render(<RangeSelector range="THIS WEEK" onChange={onChange} />);
    expect(screen.queryByText("THIS YEAR")).toBeNull();
    fireEvent.click(screen.getByText("MORE..."));
    fireEvent.click(screen.getByText("THIS YEAR"));
    expect(onChange).toHaveBeenCalledWith("THIS YEAR");
    expect(screen.queryByText("THIS YEAR")).toBeNull();
  });

  it("picking a range button also closes the dropdown", () => {
    render(<RangeSelector range="THIS WEEK" onChange={jest.fn()} />);
    fireEvent.click(screen.getByText("MORE..."));
    fireEvent.click(screen.getByText("LAST WEEK"));
    expect(screen.queryByText("THIS YEAR")).toBeNull();
  });

  it("custom range is shown as not available yet", () => {
    const onChange = jest.fn();
    render(<RangeSelector range="THIS WEEK" onChange={onChange} />);
    fireEvent.click(screen.getByText("MORE..."));
    fireEvent.click(screen.getByText("CUSTOM RANGE (SOON)"));
    expect(onChange).not.toHaveBeenCalled();
  });
});
