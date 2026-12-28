// The transaction book is in EUR unless a row says otherwise. An import from a
// US broker keeps its dollars (Transaction.currency = "USD") instead of being
// converted on the way in, so what the user paid never drifts with the exchange
// rate. Everything that adds amounts up first brings the rows into ONE currency
// with `transactionsIn` below.

import type { Transaction } from "./excel-parser";
import { BOOK_CURRENCY, fxFactor, type FxRates } from "./money";

export function currencyOf(t: Transaction): string {
  return t.currency || BOOK_CURRENCY;
}

/**
 * Dividends or interest with every amount in `target`, at today's rate. NaN when
 * the rate is missing, for the same reason as `transactionsIn`.
 */
export function incomeIn<
  T extends { amount: number; currency?: string | null; gross?: number | null; withholding?: number | null },
>(rows: T[], target: string, rates: FxRates): T[] {
  return rows.map((r) => {
    const from = r.currency || BOOK_CURRENCY;
    if (from === target) return r;
    const factor = fxFactor(from, target, rates) ?? NaN;
    const x = (v: number | null | undefined) => (v == null ? v : v * factor);
    return { ...r, amount: r.amount * factor, gross: x(r.gross), withholding: x(r.withholding), currency: target };
  });
}

export function hasForeignCurrency(rows: Array<{ currency?: string | null }>): boolean {
  return rows.some((r) => (r.currency || BOOK_CURRENCY) !== BOOK_CURRENCY);
}

/**
 * The same rows with every amount in `target`, at today's rate. Because cost and
 * price go through the same rate, a purchase in dollars shown in dollars comes
 * out exactly as it was paid, whatever the rate is.
 *
 * When a rate is missing the amounts become NaN, never the unconverted number:
 * formatMoney prints NaN as "—", and "—" is better than dollars labelled euros.
 */
export function transactionsIn(
  txns: Transaction[],
  target: string,
  rates: FxRates,
): Transaction[] {
  if (txns.every((t) => currencyOf(t) === target)) return txns;
  return txns.map((t) => {
    const from = currencyOf(t);
    if (from === target) return t;
    const factor = fxFactor(from, target, rates) ?? NaN;
    const x = (v: number | null) => (v == null ? null : v * factor);
    return {
      ...t,
      buyPrice: x(t.buyPrice),
      buyValue: x(t.buyValue),
      sellPrice: x(t.sellPrice),
      sellValue: x(t.sellValue),
      result: x(t.result),
      buyFees: x(t.buyFees ?? null),
      sellFees: x(t.sellFees ?? null),
      currency: target,
    };
  });
}
