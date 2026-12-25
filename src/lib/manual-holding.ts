import type { Transaction } from "./excel-parser";
import { BOOK_CURRENCY } from "./money";

/**
 * The row the "Add holding" form saves. Like an imported file, a purchase in
 * another currency keeps the amounts as they were paid and says which currency
 * they are in; `transactionsIn` converts them when they are added up.
 */
export function manualTransaction(input: {
  ticker: string;
  shares: number;
  /** Per share, in `currency`. */
  price: number;
  currency: string;
  buyDate: string;
}): Transaction {
  return {
    ticker: input.ticker.toUpperCase(),
    shares: input.shares,
    buyPrice: input.price,
    buyValue: input.shares * input.price,
    buyDate: input.buyDate || null,
    sellShares: null,
    sellPrice: null,
    sellValue: null,
    sellDate: null,
    result: null,
    portfolio: "manual",
    currency: input.currency === BOOK_CURRENCY ? null : input.currency,
  };
}
