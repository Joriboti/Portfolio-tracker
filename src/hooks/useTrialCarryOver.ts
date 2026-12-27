import { useCallback, useEffect, useState } from "react";
import { appendHoldings, getPortfolio, importPortfolio, refreshHistoricalPrices, refreshPrices } from "@/lib/api";
import { clearTrial, getTrial, hasTrial } from "@/lib/trial";

/**
 * What happens to the portfolio kept in this browser when its owner signs in.
 *   working → being looked at or saved
 *   ask     → the account already has a portfolio: never mixed without asking
 *   failed  → not saved; it is still in the browser and can be tried again
 */
export type CarryOver = "none" | "working" | "ask" | "failed";

// One at a time, also across tabs: two tabs signing in together would
// otherwise both save it.
async function exclusive(run: () => Promise<CarryOver>): Promise<CarryOver> {
  return navigator.locks ? await navigator.locks.request("trimm-trial-carry", run) : run();
}

async function saveTrial(userId: string, mode: "auto" | "append"): Promise<CarryOver> {
  if (!hasTrial()) return "none";
  const { transactions, dividends, interests, wealth } = getTrial();
  if (mode === "append") {
    // Only buys and sells: the import drops exact repeats of those, while a
    // dividend written in both places would count twice.
    await appendHoldings(userId, transactions);
  } else {
    const p = await getPortfolio(userId);
    const taken = [p.transactions, p.dividends, p.interests, p.wealth].some((l) => l.length > 0);
    if (taken) return "ask";
    await importPortfolio(userId, { transactions, dividends, interests, wealth });
  }
  clearTrial({ forget: true });
  void refreshHistoricalPrices(userId).catch(() => {});
  await refreshPrices(userId).catch(() => {});
  return "none";
}

export function useTrialCarryOver(userId: string | null) {
  // Decided on the first render with a user, so the account's dashboard isn't
  // mounted for a moment and then taken away.
  const [state, setState] = useState<{ userId: string | null; status: CarryOver }>({
    userId: null,
    status: "none",
  });
  const status: CarryOver =
    userId == null ? "none" : state.userId === userId ? state.status : hasTrial() ? "working" : "none";

  const run = useCallback(
    async (mode: "auto" | "append") => {
      if (!userId) return;
      setState({ userId, status: "working" });
      const next = await exclusive(() => saveTrial(userId, mode)).catch(() => "failed" as const);
      setState({ userId, status: next });
    },
    [userId],
  );

  useEffect(() => {
    if (!userId) return;
    if (hasTrial()) void run("auto");
    else setState({ userId, status: "none" });
  }, [userId, run]);

  const discard = useCallback(() => {
    clearTrial({ forget: true });
    setState({ userId, status: "none" });
  }, [userId]);

  return { status, retry: () => run("auto"), add: () => run("append"), discard };
}
