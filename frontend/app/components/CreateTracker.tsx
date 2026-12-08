import { useEffect } from "react";
import { useFetcher } from "react-router";

// One per entry being created: renders nothing, and reports how the entry's
// fetcher (key "create:<id>", submitted by hooks/useParallelCreates.ts) is doing.

export type CreateOutcome = "pending" | "saved" | "failed" | "ejected";

export interface CreateResult {
  ok: boolean;
  eject?: boolean;
}

export function CreateTracker({
  id,
  onOutcome,
}: {
  id: string;
  onOutcome: (id: string, outcome: CreateOutcome) => void;
}) {
  const fetcher = useFetcher<CreateResult>({ key: `create:${id}` });
  const { state, data } = fetcher;

  useEffect(() => {
    if (state !== "idle") onOutcome(id, "pending");
    else if (data) onOutcome(id, data.ok ? "saved" : data.eject ? "ejected" : "failed");
  }, [state, data, id, onOutcome]);

  return null;
}
