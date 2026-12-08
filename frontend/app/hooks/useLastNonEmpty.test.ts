import { renderHook } from "@testing-library/react";
import { useLastNonEmpty } from "./useLastNonEmpty";

describe("useLastNonEmpty", () => {
  it("returns the value while it is non-empty", () => {
    const { result, rerender } = renderHook(({ v }) => useLastNonEmpty(v), { initialProps: { v: "A" } });
    expect(result.current).toBe("A");
    rerender({ v: "B" });
    expect(result.current).toBe("B");
  });

  it("keeps the last non-empty value while the value is empty", () => {
    const { result, rerender } = renderHook(({ v }) => useLastNonEmpty(v), { initialProps: { v: "A" } });
    rerender({ v: "" });
    expect(result.current).toBe("A");
    rerender({ v: "C" });
    expect(result.current).toBe("C");
  });

  it("is empty until a value arrives", () => {
    const { result, rerender } = renderHook(({ v }) => useLastNonEmpty(v), { initialProps: { v: "" } });
    expect(result.current).toBe("");
    rerender({ v: "A" });
    expect(result.current).toBe("A");
  });
});
