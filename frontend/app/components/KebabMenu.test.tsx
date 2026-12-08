import { fireEvent, render, screen } from "@testing-library/react";
import { KebabMenu } from "./KebabMenu";

function renderMenu(open: boolean) {
  const props = { open, onToggle: jest.fn(), onNavigate: jest.fn(), onLogout: jest.fn() };
  render(<KebabMenu {...props} />);
  return props;
}

describe("KebabMenu", () => {
  it("closed: shows only the button, which toggles the menu", () => {
    const props = renderMenu(false);
    expect(screen.queryByText("REPORTS")).toBeNull();
    fireEvent.click(screen.getByText("⋮"));
    expect(props.onToggle).toHaveBeenCalledTimes(1);
  });

  it("open: each item navigates to its path", () => {
    const props = renderMenu(true);
    fireEvent.click(screen.getByText("REPORTS"));
    fireEvent.click(screen.getByText("SETTINGS"));
    expect(props.onNavigate.mock.calls).toEqual([["/reports"], ["/settings"]]);
  });

  it("open: LOG OUT calls onLogout", () => {
    const props = renderMenu(true);
    fireEvent.click(screen.getByText("LOG OUT"));
    expect(props.onLogout).toHaveBeenCalledTimes(1);
  });

  it("clicks on the button and inside the menu don't reach the page (which closes it)", () => {
    const pageClick = jest.fn();
    render(
      <div onClick={pageClick}>
        <KebabMenu open onToggle={jest.fn()} onNavigate={jest.fn()} onLogout={jest.fn()} />
      </div>,
    );
    fireEvent.click(screen.getByText("⋮"));
    fireEvent.click(screen.getByText("REPORTS"));
    expect(pageClick).not.toHaveBeenCalled();
  });
});
