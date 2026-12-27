// The one list of dividends every figure on the dashboard adds up: the stat at
// the top, the Dividends card, the per-ticker table and the performance card.
// Before this each of them chose its own source and the same page showed three
// different totals.

import { normalizeTicker, type ComputedDividend, type Dividend } from "./excel-parser";
import { BOOK_CURRENCY, convertMoney, type FxRates } from "./money";

export type DividendIncome = {
  /**
   * "recorded": what the user wrote down in the Excel, and nothing else.
   * "estimate": nothing written down, so shares held × dividend per share.
   */
  source: "recorded" | "estimate";
  /** To show, in the requested currency. */
  rows: Dividend[];
  /**
   * To add to the gain and the IRR. Empty for an estimate: only money the user
   * says they received counts as a gain.
   */
  counted: Dividend[];
  /** Tickers left out because there is no exchange rate for their currency. */
  noRate: string[];
};

export function dividendIncome(input: {
  auto: ComputedDividend[];
  /** Rows from the Excel or a broker, each in its own currency. */
  recorded: Dividend[];
  /**
   * Whether the Excel has any dividend at all. Not the same as `recorded`
   * having rows: hiding a holding must not turn the rest into an estimate.
   */
  hasRecorded: boolean;
  currency: string;
  fxRates: FxRates;
}): DividendIncome {
  const { auto, recorded, hasRecorded, currency, fxRates } = input;
  const rows: Dividend[] = [];
  const noRate = new Set<string>();

  const add = (ticker: string, date: string | null, amount: number, from: string) => {
    const conv = convertMoney(amount, from, currency, fxRates);
    if (conv) rows.push({ ticker, date, amount: conv.value });
    else noRate.add(ticker);
  };

  if (hasRecorded) {
    for (const d of recorded) add(normalizeTicker(d.ticker), d.date, d.amount, d.currency || BOOK_CURRENCY);
  } else {
    for (const d of auto) add(d.ticker, d.exDate, d.total, d.currency);
  }

  return {
    source: hasRecorded ? "recorded" : "estimate",
    rows,
    counted: hasRecorded ? rows : [],
    noRate: [...noRate].sort(),
  };
}

export function totalIncome(rows: Dividend[]): number {
  return rows.reduce((s, d) => s + d.amount, 0);
}
