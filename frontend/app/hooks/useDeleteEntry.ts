import { useCallback, useEffect, useRef, useState } from "react";
import { useRevalidator } from "react-router";

// DEL hides the row at once and sends one request to the entries/delete
// resource route. If the delete fails, the row shows again. A deleted row stays
// hidden, so it doesn't flash back before the revalidated list arrives.

type DeleteResult = { ok: true } | { ok: false; auth?: boolean };

const DELETE_TIMEOUT_MS = 10_000;

async function sendDelete(id: string): Promise<DeleteResult> {
  try {
    const res = await fetch("/entries/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
      signal: AbortSignal.timeout(DELETE_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false };
    return (await res.json()) as DeleteResult;
  } catch {
    return { ok: false }; // offline, timeout, connection reset
  }
}

export function useDeleteEntry() {
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(() => new Set());
  const sent = useRef(new Set<string>());
  const revalidator = useRevalidator();
  const revalidate = useRef(revalidator.revalidate);
  useEffect(() => {
    revalidate.current = revalidator.revalidate;
  });

  const remove = useCallback(async (id: string) => {
    if (sent.current.has(id)) return;
    sent.current.add(id);
    setHiddenIds((s) => new Set(s).add(id));

    const result = await sendDelete(id);
    if (!result.ok) {
      sent.current.delete(id);
      setHiddenIds((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
    // Deleted: refresh the list. Session lost: the loader's 401 shows the login prompt.
    if (result.ok || result.auth) revalidate.current();
  }, []);

  return { hiddenIds, remove };
}
