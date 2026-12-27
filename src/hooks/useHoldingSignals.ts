import { useEffect, useState } from "react";
import { getHoldingSignals } from "@/lib/api";
import type { HoldingSignals } from "@/lib/signals";

const PARALLEL = 5;
// Kept for the visit: the figures move once a day. A failed lookup is dropped.
const cache = new Map<string, Promise<HoldingSignals | null>>();

function load(ticker: string): Promise<HoldingSignals | null> {
  let p = cache.get(ticker);
  if (!p) {
    p = getHoldingSignals(ticker);
    cache.set(ticker, p);
    p.catch(() => cache.delete(ticker));
  }
  return p;
}

export type SignalsState = {
  /** Null for a holding that could not be looked up. */
  byTicker: Record<string, HoldingSignals | null>;
  done: number;
  total: number;
  failed: number;
  retry: () => void;
};

/** The notices of each holding, filled in as they arrive. `key`: tickers joined by commas. */
export function useHoldingSignals(key: string): SignalsState {
  const [state, setState] = useState<Omit<SignalsState, "retry">>({ byTicker: {}, done: 0, total: 0, failed: 0 });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const queue = key ? key.split(",") : [];
    const total = queue.length; // read now: the queue empties before React runs the updater
    let cancelled = false;
    setState((s) => ({ byTicker: s.byTicker, done: 0, total, failed: 0 }));
    const next = async (): Promise<void> => {
      const ticker = queue.shift();
      if (!ticker || cancelled) return;
      let found: HoldingSignals | null = null;
      let failed = 0;
      try {
        found = await load(ticker);
      } catch {
        failed = 1;
      }
      if (cancelled) return;
      setState((s) => ({
        ...s,
        byTicker: { ...s.byTicker, [ticker]: found },
        done: s.done + 1,
        failed: s.failed + failed,
      }));
      return next();
    };
    for (let i = 0; i < PARALLEL; i++) void next();
    return () => {
      cancelled = true;
    };
  }, [key, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
