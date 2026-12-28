import { useEffect, useReducer } from "react";
import { startTicker } from "@/lib/ticker";

/**
 * The current time, re-rendering the caller every `intervalMs` while `enabled`
 * and the tab is visible. The time is read on each render, so a render caused
 * by something else (new queue data) is never up to one interval behind.
 */
export function useNow(intervalMs: number, enabled = true): number {
  const [, tick] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (!enabled) return;
    return startTicker(tick, intervalMs, document);
  }, [intervalMs, enabled]);

  return Date.now();
}
