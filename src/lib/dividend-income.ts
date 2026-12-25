// The one list of dividends every figure on the dashboard adds up: the stat at
// the top, the Dividends card, the per-ticker table and the performance card.
// Before this each of them chose its own source (open positions only, all
// positions, or just the Excel's rows) and the same page showed three totals.

import { normalizeTicker, type ComputedDividend, type Dividend, type Transaction } from "./excel-parser";
import { BOOK_CURRENCY, convertMoney, type FxRates } from "./money";

/** A dividend with its amount already in the requested currency. */
export type DividendIncomeRow = Dividend;

export type DividendIncome = {
  rows: DividendIncomeRow[];
  /** Tickers left out because there is no exchange rate for their currency. */
  noRate: string[];
  /**
   * Excel dividends left out because their name matches none of the trades.
   * They may be a second name for a holding already counted automatically, and
   * adding them could count the same payment twice.
   */
  unmatched: string[];
};

/**
 * Per ticker: the automatic dividends (shares held on each ex-date) when there
 * are any, otherwise the ones recorded in the Excel. Never both, because they
 * are the same payments seen twice. Closed positions count: that income was
 * received too.
 */
export function dividendIncome(input: {
  auto: ComputedDividend[];
  /** Rows from the Excel, in EUR. */
  recorded: Dividend[];
  txns: Transaction[];
  currency: string;
  fxRates: FxRates;
}): DividendIncome {
  const { auto, recorded, currency, fxRates } = input;
  const rows: DividendIncomeRow[] = [];
  const noRate = new Set<string>();
  const unmatched = new Set<string>();

  const add = (ticker: string, date: string | null, amount: number, from: string) => {
    const conv = convertMoney(amount, from, currency, fxRates);
    if (conv) rows.push({ ticker, date, amount: conv.value });
    else noRate.add(ticker);
  };

  for (const d of auto) add(d.ticker, d.exDate, d.total, d.currency);

  const automatic = new Set(auto.map((d) => d.ticker));
  const traded = new Set(input.txns.map((t) => normalizeTicker(t.ticker)));
  for (const d of recorded) {
    const ticker = normalizeTicker(d.ticker);
    if (automatic.has(ticker)) continue;
    if (automatic.size > 0 && !traded.has(ticker)) {
      unmatched.add(ticker);
      continue;
    }
    add(ticker, d.date, d.amount, BOOK_CURRENCY);
  }

  return { rows, noRate: [...noRate].sort(), unmatched: [...unmatched].sort() };
}

export function totalIncome(rows: DividendIncomeRow[]): number {
  return rows.reduce((s, d) => s + d.amount, 0);
}
