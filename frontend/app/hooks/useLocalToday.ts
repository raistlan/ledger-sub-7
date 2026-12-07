import { useEffect, useState } from "react";
import { toISODate } from "~/utils/weeks";

/**
 * Today's date in the user's timezone, as YYYY-MM-DD.
 *
 * Render code also runs during SSR, where the clock is the server's. So the
 * first render uses serverToday (the loader's date from the localDate cookie),
 * which SSR and hydration agree on; the browser's own date replaces it in an
 * effect. That covers the first visit (no cookie yet) and a page left open
 * past midnight until the next render.
 */
export function useLocalToday(serverToday: string): string {
  const [today, setToday] = useState(serverToday);
  useEffect(() => {
    setToday(toISODate(new Date()));
  }, []);
  return today;
}
