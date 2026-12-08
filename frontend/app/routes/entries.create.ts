import type { Route } from "./+types/entries.create";
import { ApiClient } from "~/lib/api.server";

// The resource route the outbox (hooks/useEntryOutbox.ts) posts one entry to.
// Always answers with JSON, never throws, so a failure can't replace the home screen.
//   { ok: true }                       saved (or already saved: same id)
//   { ok: false, retry: true }         server or network trouble: try again
//   { ok: false, retry: false }        rejected (4xx): eject the entry
//   { ok: false, auth: true }          session expired

export async function action({ request }: Route.ActionArgs) {
  const api = new ApiClient(request.headers.get("Cookie") ?? "");
  const body = await request.json().catch(() => null);
  if (!body) return Response.json({ ok: false, retry: false });
  try {
    await api.post("/entries", body);
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof Response) {
      if (e.status === 401) return Response.json({ ok: false, auth: true });
      return Response.json({ ok: false, retry: e.status >= 500 });
    }
    return Response.json({ ok: false, retry: true });
  }
}
