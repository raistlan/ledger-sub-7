/** @jest-environment node */
import { action } from "./entries.create";

function call(body: unknown) {
  const request = new Request("http://localhost/entries/create", {
    method: "POST",
    headers: { Cookie: "access_token=t; csrf_token=c", "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return action({ request } as Parameters<typeof action>[0]).then((r) => r.json());
}

const backend = (status: number) =>
  jest.spyOn(global, "fetch").mockResolvedValue(
    new Response(JSON.stringify(status < 300 ? { data: {} } : { error: {} }), { status }),
  );

afterEach(() => jest.restoreAllMocks());

describe("entries.create action", () => {
  it("answers ok when the backend saves", async () => {
    backend(200);
    expect(await call({ id: "a" })).toEqual({ ok: true });
  });

  it("asks for a retry on a server error", async () => {
    backend(503);
    expect(await call({ id: "a" })).toEqual({ ok: false, retry: true });
  });

  it("asks for a retry when the backend can't be reached", async () => {
    jest.spyOn(global, "fetch").mockRejectedValue(new TypeError("fetch failed"));
    expect(await call({ id: "a" })).toEqual({ ok: false, retry: true });
  });

  it("rejects without retry on a 4xx", async () => {
    backend(422);
    expect(await call({ id: "a" })).toEqual({ ok: false, retry: false });
  });

  it("reports a lost session", async () => {
    backend(401);
    expect(await call({ id: "a" })).toEqual({ ok: false, auth: true });
  });

  it("rejects a body that isn't JSON", async () => {
    expect(await call("nope")).toEqual({ ok: false, retry: false });
  });
});
