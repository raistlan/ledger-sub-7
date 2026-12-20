import { fireEvent, render, screen } from "@testing-library/react";
import { DialogOverlay } from "./W95Dialog";

describe("DialogOverlay", () => {
  it("closes on Escape wherever the focus is, and on no other key", () => {
    const onClose = jest.fn();
    render(<DialogOverlay onClose={onClose}>hi</DialogOverlay>);
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls only the latest onClose", () => {
    const first = jest.fn();
    const second = jest.fn();
    const { rerender } = render(<DialogOverlay onClose={first}>hi</DialogOverlay>);
    rerender(<DialogOverlay onClose={second}>hi</DialogOverlay>);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("stops listening once closed", () => {
    const onClose = jest.fn();
    const { unmount } = render(<DialogOverlay onClose={onClose}>hi</DialogOverlay>);
    unmount();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });
});
