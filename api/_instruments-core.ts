// What Yahoo says about the instruments in a broker statement: sector, filing
// currency and, for an ETF, what it holds. The same fields the browser reads
// through fundamentals-get's ?quote= mode, so both kinds of card see the same.

import { parseFund } from "./_fund-core.js";
import { withCountries } from "../src/lib/etf-index.js";
import type { Instrument } from "./_broker-snapshot.js";

const CONCURRENCY = 6;
// The broker statement comes first and can be slow; this must still leave room
// inside the function's 60 seconds to sign and store the card.
const BUDGET_MS = 15_000;

export type SummaryClient = {
  quoteSummary: (
    symbol: string,
    opts: { modules: string[] },
    moduleOpts?: { validateResult?: boolean },
  ) => Promise<unknown>;
};

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export function parseInstrument(ticker: string, summary: unknown): Instrument {
  const qs = rec(summary);
  const fund = parseFund(qs);
  return {
    currency: str(rec(qs.financialData).financialCurrency) ?? str(rec(qs.price).currency),
    sector: str(rec(qs.assetProfile).sector),
    fund: fund ? withCountries(ticker, fund) : null,
  };
}

/** `unread` lists the tickers Yahoo did not answer for, or not in time. */
export async function lookUpInstruments(
  yahoo: SummaryClient,
  tickers: string[],
  budgetMs = BUDGET_MS,
): Promise<{ instruments: Record<string, Instrument>; unread: string[] }> {
  const found: Record<string, Instrument> = {};
  const queue = [...tickers];
  let expired = false;
  const worker = async () => {
    for (let t = queue.shift(); t !== undefined && !expired; t = queue.shift()) {
      try {
        const qs = await yahoo.quoteSummary(
          t,
          { modules: ["financialData", "assetProfile", "price", "quoteType", "topHoldings"] },
          { validateResult: false },
        );
        if (!expired) found[t] = parseInstrument(t, qs);
      } catch {
        /* reported in `unread` */
      }
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(Array.from({ length: CONCURRENCY }, worker)),
    new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        resolve();
      }, budgetMs);
    }),
  ]);
  clearTimeout(timer);
  return { instruments: found, unread: tickers.filter((t) => !found[t]) };
}
