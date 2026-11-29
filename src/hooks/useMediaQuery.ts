import { useCallback, useSyncExternalStore } from "react";

// Every message row asks the same few queries, so we share one list per query.
const queryLists = new Map<string, MediaQueryList>();
let listsMadeBy: typeof window.matchMedia | null = null;

function queryList(query: string): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return null;
  if (listsMadeBy !== window.matchMedia) {
    queryLists.clear();
    listsMadeBy = window.matchMedia;
  }
  let list = queryLists.get(query);
  if (!list) {
    list = window.matchMedia(query);
    queryLists.set(query, list);
  }
  return list;
}

// Tailwind's md: styles start at 768px, so we end the narrow layout just below it.
export const NARROW_VIEW_QUERY = "(max-width: 767.98px)";

export function useMediaQuery(query = NARROW_VIEW_QUERY): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = queryList(query);
      list?.addEventListener("change", onChange);
      return () => list?.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => queryList(query)?.matches ?? false,
    () => false,
  );
}
