// Live company or fund data for every position of a portfolio, for the X-ray
// page and the dashboard card.

import { getLiveCompany, type LiveCompany } from "./api";

const CONCURRENCY = 5;

/** Run an async mapper with a fixed concurrency ceiling, preserving order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const idx = next++;
      if (idx >= items.length) break;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * One entry per ticker, in order; null when it could not be read. A miss is
 * tried once more: without an answer an ETF is graded as a single holding.
 */
export function lookUpCompanies(
  tickers: string[],
  onDone?: () => void,
): Promise<(LiveCompany | null)[]> {
  return mapLimit(tickers, CONCURRENCY, async (ticker) => {
    const read = () => getLiveCompany(ticker).catch(() => null);
    const company = (await read()) ?? (await read());
    onDone?.();
    return company;
  });
}
