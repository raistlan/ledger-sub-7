/** @jest-environment node */
import { action } from "./entries.delete";

function call(body: unknown) {
  const request = new Request("http://localhost/entries/delete", {
    method: "POST",
    headers: { Cookie: "access_token=t; csrf_token=c", "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return action({ request } as Parameters<typeof action>[0]).then((r) => r.json());
}

const backend = (status: number) =>
  jest.spyOn(global, "fetch").mockResolvedValue(
    new Response(JSON.stringify(status < 300 ? { data: { ok: true } } : { error: {} }), { status }),
  );

afterEach(() => jest.restoreAllMocks());

describe("entries.delete action", () => {
  it("answers ok when the backend deletes, and calls DELETE on the entry", async () => {
    const fetch = backend(200);
    expect(await call({ id: "a" })).toEqual({ ok: true });
    expect(fetch.mock.calls[0][0]).toMatch(/\/api\/v1\/entries\/a$/);
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: "DELETE" });
  });

  it("answers ok when the entry is already gone", async () => {
    backend(404);
    expect(await call({ id: "a" })).toEqual({ ok: true });
  });

  it("fails on a server error", async () => {
    backend(503);
    expect(await call({ id: "a" })).toEqual({ ok: false });
  });

  it("fails when the backend can't be reached", async () => {
    jest.spyOn(global, "fetch").mockRejectedValue(new TypeError("fetch failed"));
    expect(await call({ id: "a" })).toEqual({ ok: false });
  });

  it("reports a lost session", async () => {
    backend(401);
    expect(await call({ id: "a" })).toEqual({ ok: false, auth: true });
  });

  it("fails on a body without an id, without calling the backend", async () => {
    const fetch = backend(200);
    expect(await call("nope")).toEqual({ ok: false });
    expect(await call({ id: "a/../b" })).toEqual({ ok: false });
    expect(fetch).not.toHaveBeenCalled();
  });
});
