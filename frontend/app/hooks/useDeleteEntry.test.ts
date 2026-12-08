import { act, renderHook, waitFor } from "@testing-library/react";
import { useDeleteEntry } from "./useDeleteEntry";

const mockRevalidate = jest.fn();
jest.mock("react-router", () => ({
  useRevalidator: () => ({ revalidate: mockRevalidate }),
}));

type Answer = { ok: boolean; auth?: boolean } | Error;

/** fetch that answers each call with the next answer, recording the ids posted. */
function mockFetch(...answers: Answer[]) {
  const posted: string[] = [];
  const resolvers: Array<() => void> = [];
  (global as { fetch?: unknown }).fetch = jest.fn(
    (_url: string, init: RequestInit) =>
      new Promise((resolve, reject) => {
        posted.push(JSON.parse(init.body as string).id);
        const answer = answers.shift() ?? { ok: true };
        resolvers.push(() =>
          answer instanceof Error
            ? reject(answer)
            : resolve({ ok: true, json: async () => answer }),
        );
      }),
  );
  /** Let the oldest outstanding request answer. */
  const answerNext = () => act(async () => resolvers.shift()?.());
  return { posted, answerNext };
}

afterEach(() => {
  mockRevalidate.mockReset();
  delete (global as { fetch?: unknown }).fetch;
});

describe("useDeleteEntry", () => {
  it("hides the entry at once, before the server answers", () => {
    mockFetch();
    const { result } = renderHook(() => useDeleteEntry());
    act(() => void result.current.remove("a"));
    expect(result.current.hiddenIds.has("a")).toBe(true);
  });

  it("keeps it hidden after a delete, and revalidates", async () => {
    const { posted, answerNext } = mockFetch({ ok: true });
    const { result } = renderHook(() => useDeleteEntry());
    act(() => void result.current.remove("a"));
    await answerNext();
    expect(posted).toEqual(["a"]);
    expect(result.current.hiddenIds.has("a")).toBe(true);
    expect(mockRevalidate).toHaveBeenCalledTimes(1);
  });

  it("shows the entry again when the server refuses", async () => {
    const { answerNext } = mockFetch({ ok: false });
    const { result } = renderHook(() => useDeleteEntry());
    act(() => void result.current.remove("a"));
    await answerNext();
    expect(result.current.hiddenIds.has("a")).toBe(false);
    expect(mockRevalidate).not.toHaveBeenCalled();
  });

  it("shows the entry again when the network fails", async () => {
    const { answerNext } = mockFetch(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useDeleteEntry());
    act(() => void result.current.remove("a"));
    await answerNext();
    expect(result.current.hiddenIds.has("a")).toBe(false);
  });

  it("on a lost session, shows the entry and revalidates for the login prompt", async () => {
    const { answerNext } = mockFetch({ ok: false, auth: true });
    const { result } = renderHook(() => useDeleteEntry());
    act(() => void result.current.remove("a"));
    await answerNext();
    expect(result.current.hiddenIds.has("a")).toBe(false);
    expect(mockRevalidate).toHaveBeenCalledTimes(1);
  });

  it("sends one request per entry, however often it's asked", async () => {
    const { posted } = mockFetch();
    const { result } = renderHook(() => useDeleteEntry());
    act(() => void result.current.remove("a"));
    act(() => void result.current.remove("a"));
    await waitFor(() => expect(posted).toEqual(["a"]));
  });

  it("restores only the entry whose delete failed", async () => {
    const { answerNext } = mockFetch({ ok: false }, { ok: true });
    const { result } = renderHook(() => useDeleteEntry());
    act(() => void result.current.remove("a"));
    act(() => void result.current.remove("b"));
    await answerNext();
    await answerNext();
    expect([...result.current.hiddenIds]).toEqual(["b"]);
  });
});
