import type { Route } from "./+types/entries.delete";
import { ApiClient } from "~/lib/api.server";

// The resource route DEL posts to (hooks/useDeleteEntry.ts).
// Always answers with JSON, never throws, so a failure can't replace the home screen.
//   { ok: true }                 deleted, or already gone (404)
//   { ok: false }                anything else: the row comes back
//   { ok: false, auth: true }    session expired

const ID = /^[0-9A-Za-z-]+$/;

export async function action({ request }: Route.ActionArgs) {
  const api = new ApiClient(request.headers.get("Cookie") ?? "");
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  const id = body?.id;
  if (typeof id !== "string" || !ID.test(id)) return Response.json({ ok: false });
  try {
    await api.delete(`/entries/${id}`);
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof Response && e.status === 404) return Response.json({ ok: true });
    if (e instanceof Response && e.status === 401) return Response.json({ ok: false, auth: true });
    return Response.json({ ok: false });
  }
}
