import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { act, renderHook } from "@testing-library/react";
import { localDate } from "~/utils/localDate";
import { useLocalToday } from "./useLocalToday";

function Today({ serverToday }: { serverToday: string }) {
  return createElement("span", null, useLocalToday(serverToday));
}

describe("useLocalToday", () => {
  afterEach(() => act(() => localDate.clear()));

  it("renders the loader's date on the server", () => {
    act(() => localDate.set("2030-01-02")); // even if the store has a value
    const html = renderToString(createElement(Today, { serverToday: "2000-01-01" }));
    expect(html).toContain("2000-01-01");
  });

  it("uses the loader's date until root.tsx publishes the browser's", () => {
    const { result } = renderHook(() => useLocalToday("2000-01-01"));
    expect(result.current).toBe("2000-01-01");
  });

  it("follows the browser's date once published, including a new day", () => {
    act(() => localDate.set("2030-01-01"));
    const { result } = renderHook(() => useLocalToday("2000-01-01"));
    expect(result.current).toBe("2030-01-01");
    act(() => localDate.set("2030-01-02"));
    expect(result.current).toBe("2030-01-02");
  });
});
