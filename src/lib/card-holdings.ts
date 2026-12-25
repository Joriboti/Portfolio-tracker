// The dashboard card's input for the X-ray calculation: the same facts about
// each position as the X-ray page, valued at the prices the dashboard shows.

import type { Position } from "./excel-parser";
import type { Fundamentals, LiveCompany, PriceQuote } from "./api";
import { withCountries } from "./etf-index";
import { convertMoney } from "./money";
import type { XrayHoldingInput } from "./xray";

export function cardHoldings(input: {
  positions: Position[];
  /** One per position, in order; null when it could not be looked up. */
  companies: (LiveCompany | null)[];
  quotes: Record<string, PriceQuote>;
  fxRates: Record<string, number>;
  fundamentals: Record<string, Fundamentals>;
}): XrayHoldingInput[] {
  return input.positions.map((p, i) => {
    const c = input.companies[i];
    const quote = input.quotes[p.ticker];
    const cached = input.fundamentals[p.ticker];
    // A missing exchange rate leaves the position at cost: signing dollars as
    // euros would be worse.
    const price = quote
      ? convertMoney(quote.price, quote.currency ?? "EUR", "EUR", input.fxRates)
      : c?.price != null
        ? convertMoney(c.price, c.quoteCurrency ?? "USD", "EUR", input.fxRates)
        : null;
    return {
      ticker: p.ticker,
      shares: p.shares,
      costEur: p.totalCost,
      avgCostEur: p.avgCost,
      realizedPlEur: p.realizedPL,
      marketValueEur: price ? price.value * p.shares : null,
      currency: c?.currency ?? quote?.currency ?? null,
      sector: c?.fundamentals.sector ?? cached?.sector ?? null,
      trailingPe: c?.fundamentals.trailingPe ?? cached?.trailingPe ?? null,
      fund: c?.fund ? withCountries(p.ticker, c.fund) : null,
    };
  });
}
