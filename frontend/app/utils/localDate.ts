/**
 * The browser's local date (YYYY-MM-DD), published by root.tsx.
 *
 * root.tsx reads the browser's clock in one place (a useEffect, browser only):
 * on load and whenever the tab becomes visible. It writes the localDate cookie
 * for SSR loaders and sets this store for render code (hooks/useLocalToday).
 * Nothing here reads a clock.
 */
export type DateStore = {
  get(): string | null;
  set(iso: string): void;
  clear(): void;
  subscribe(listener: () => void): () => void;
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
