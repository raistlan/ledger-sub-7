import { useSyncExternalStore } from "react";
import { localDate } from "~/utils/localDate";

/**
 * Today's date in the user's timezone, as YYYY-MM-DD.
 *
 * Render code also runs during SSR, where the clock is the server's. So the
 * server render and hydration use serverToday (the loader's date, from the
 * localDate cookie). In the browser the hook follows the date root.tsx
 * publishes (utils/localDate.ts), which it reads again whenever the tab
 * becomes visible, so a page left open past midnight moves to the new day.
 */
export function useLocalToday(serverToday: string): string {
  return useSyncExternalStore(
    localDate.subscribe,
    () => localDate.get() ?? serverToday,
    () => serverToday,
  );
}
