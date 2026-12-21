import { toISODate } from "~/utils/weeks";

/**
 * The browser's local date (YYYY-MM-DD).
 *
 * publishBrowserDate is the one place the browser's clock is read: on load and
 * whenever the tab becomes visible. It writes the localDate cookie for SSR
 * loaders and sets this store for render code (hooks/useLocalToday). root.tsx
 * starts it, in the browser only.
 */
export type DateStore = {
  get(): string | null;
  set(iso: string): void;
  clear(): void;
  subscribe: (listener: () => void) => () => void;
};

export function createDateStore(): DateStore {
  let value: string | null = null;
  const listeners = new Set<() => void>();
  const update = (next: string | null) => {
    if (next === value) return;
    value = next;
    for (const l of listeners) l();
  };
  return {
    get: () => value,
    set: (iso) => update(iso),
    clear: () => update(null),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const localDate = createDateStore();

/** Publish the browser's date now and each time the tab becomes visible. Browser only. */
export function publishBrowserDate({
  store = localDate,
  now = Date.now,
}: { store?: DateStore; now?: () => number } = {}): () => void {
  function publish() {
    if (document.visibilityState !== "visible") return;
    const iso = toISODate(new Date(now()));
    document.cookie = `localDate=${iso}; path=/; SameSite=Lax`;
    store.set(iso);
  }

  publish();
  document.addEventListener("visibilitychange", publish);
  return () => document.removeEventListener("visibilitychange", publish);
}
