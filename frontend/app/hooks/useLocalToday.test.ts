import { renderHook } from "@testing-library/react";
import { useLocalToday } from "./useLocalToday";

function localIso(d = new Date()): string {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

describe("useLocalToday", () => {
  it("renders the server's date first, so SSR and hydration agree", () => {
    const seen: string[] = [];
    renderHook(() => {
      const v = useLocalToday("2000-01-01");
      seen.push(v);
      return v;
    });
    expect(seen[0]).toBe("2000-01-01");
  });

  it("then switches to the browser's local date", () => {
    const { result } = renderHook(() => useLocalToday("2000-01-01"));
    expect(result.current).toBe(localIso());
  });

  it("returns a string in YYYY-MM-DD format", () => {
    const { result } = renderHook(() => useLocalToday("2000-01-01"));
    expect(result.current).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
