import { useCallback, useSyncExternalStore } from "react";
import { useRevalidator } from "react-router";
import type { WeekStartDay } from "~/types/api";
import { localDate } from "~/utils/localDate";
import { isSameWeek } from "~/utils/weeks";

export function useWeekRefresh(loaderToday: string, startDay: WeekStartDay) {
  const { revalidate } = useRevalidator();

  const subscribe = useCallback(
    (onChange: () => void) => {
      const refreshIfStale = () => {
        const today = localDate.get();
        if (today && !isSameWeek(today, loaderToday, startDay)) void revalidate();
      };
      const unsubscribe = localDate.subscribe(() => {
        onChange();
        refreshIfStale();
      });
      refreshIfStale();
      return unsubscribe;
    },
    [loaderToday, startDay, revalidate],
  );

  const localToday = useSyncExternalStore(
    subscribe,
    () => localDate.get() ?? loaderToday,
    () => loaderToday,
  );

  return { localToday, stale: !isSameWeek(localToday, loaderToday, startDay) };
}
