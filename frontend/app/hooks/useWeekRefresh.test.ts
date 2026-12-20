import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { act, renderHook } from "@testing-library/react";
import { localDate } from "~/utils/localDate";
import { useWeekRefresh } from "./useWeekRefresh";

const mockRevalidate = jest.fn();
jest.mock("react-router", () => ({
  useRevalidator: () => ({ revalidate: mockRevalidate }),
}));

const WEDNESDAY = "2030-01-02";
const SATURDAY = "2030-01-05";
const NEXT_SUNDAY = "2030-01-06";

const renderWeek = (loaderToday: string) =>
  renderHook(({ loaderToday }) => useWeekRefresh(loaderToday, 0), { initialProps: { loaderToday } });

describe("useWeekRefresh", () => {
  beforeEach(() => mockRevalidate.mockReset());
  afterEach(() => act(() => localDate.clear()));

  it("renders the loader's date on the server, never stale", () => {
    localDate.set(NEXT_SUNDAY);
    function Probe() {
      const { localToday, stale } = useWeekRefresh(WEDNESDAY, 0);
      return createElement("span", null, `${localToday} ${stale}`);
    }
    expect(renderToString(createElement(Probe))).toContain(`${WEDNESDAY} false`);
  });

  it("leaves the list alone when the dates are in the same week", () => {
    localDate.set(WEDNESDAY);
    const { result } = renderWeek(WEDNESDAY);
    act(() => localDate.set(SATURDAY));
    expect(result.current).toEqual({ localToday: SATURDAY, stale: false });
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it("reloads once when the page loads with another week's date", () => {
    localDate.set(NEXT_SUNDAY);
    const { result, rerender } = renderWeek(SATURDAY);
    expect(result.current).toEqual({ localToday: NEXT_SUNDAY, stale: true });
    rerender({ loaderToday: SATURDAY });
    expect(mockRevalidate).toHaveBeenCalledTimes(1);
  });

  it("reloads when an open page crosses into a new week, until the new list arrives", () => {
    localDate.set(SATURDAY);
    const { result, rerender } = renderWeek(SATURDAY);
    expect(result.current.stale).toBe(false);
    act(() => localDate.set(NEXT_SUNDAY));
    expect(result.current.stale).toBe(true);
    expect(mockRevalidate).toHaveBeenCalledTimes(1);
    rerender({ loaderToday: NEXT_SUNDAY });
    expect(result.current.stale).toBe(false);
    expect(mockRevalidate).toHaveBeenCalledTimes(1);
  });

  it("stops following the date after unmount", () => {
    localDate.set(SATURDAY);
    const { unmount } = renderWeek(SATURDAY);
    unmount();
    act(() => localDate.set(NEXT_SUNDAY));
    expect(mockRevalidate).not.toHaveBeenCalled();
  });
});
