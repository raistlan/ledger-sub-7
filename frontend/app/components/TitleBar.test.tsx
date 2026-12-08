import { fireEvent, render, screen } from "@testing-library/react";
import { TitleBar } from "./TitleBar";

const navigate = jest.fn();
jest.mock("react-router", () => ({ useNavigate: () => navigate }));

describe("TitleBar", () => {
  it("shows the title", () => {
    render(<TitleBar title="REPORTS" />);
    expect(screen.getByText("REPORTS")).toBeTruthy();
  });

  it("the back button goes home", () => {
    render(<TitleBar title="SETTINGS" />);
    fireEvent.click(screen.getByText("◄"));
    expect(navigate).toHaveBeenCalledWith("/");
  });
});
