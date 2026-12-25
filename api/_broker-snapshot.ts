// Builds a snapshot body from broker-supplied positions, server-side.
//
// Why here and not in the browser: the "broker" tier is the app's strongest
// claim, and snapshot-create refuses a client-issued one on purpose. So the
// figures behind a broker-tier card have to be derived where the broker data
// lands — in the function that fetched it — with the client never in a position
// to adjust a weight on the way past.
//
// The scoring is imported from src/lib/diversification, the same code the
// browser runs, ETFs opened included, so a self-tier and a broker-tier card of
// the same portfolio grade identically. Neither that module nor src/lib/verify
// reaches the Excel parser, so nothing here drags it into a serverless bundle.

import { measureDiversification } from "../src/lib/diversification.js";
import type { FundData } from "../src/lib/lookthrough.js";
import { roundTo, spreadFields, type SnapshotBody } from "../src/lib/verify.js";

/** What we know about an instrument, whoever holds it. */
export type Instrument = {
  /** Currency the company reports in. */
  currency: string | null;
  sector: string | null;
  fund: FundData | null;
};

/** One position as normalised by the broker adapter, in its own currency. */
export type BrokerPosition = {
  ticker: string;
  currency: string;
  quantity: number;
  /** Market value in `currency`. */
  value: number | null;
  /** Cost basis in `currency`. */
  cost: number | null;
};

/**
 * FX map as stored in `fx_rates`: USD per 1 unit of the currency.
 *
 * Note this is the opposite of what db/schema.sql's comment says — the rows are
 * written from Yahoo's `EURUSD=X` quote, which is USD per 1 EUR. The convention
 * is verified against prices-update.ts, and getting it backwards would silently
 * mis-scale every non-EUR holding on the card.
 */
export type UsdPerUnit = Record<string, number>;

/** Convert an amount in `ccy` to EUR. Null when a needed rate is missing. */
export function toEur(amount: number, ccy: string, rates: UsdPerUnit): number | null {
  const eur = rates.EUR;
  if (!eur) return null;
  const c = ccy.toUpperCase();
  let usd: number;
  if (c === "USD") usd = amount;
  else if (c === "GBP") usd = amount * (rates.GBP ?? NaN);
  // Some venues quote in pence/cents of the major unit.
  else if (c === "GBX" || c === "GBP.PENCE") usd = (amount / 100) * (rates.GBP ?? NaN);
  else usd = amount * (rates[c] ?? NaN);
  if (!Number.isFinite(usd)) return null;
  return usd / eur;
}

export type BrokerBodyResult =
  | { ok: true; body: SnapshotBody; skipped: string[] }
  | { ok: false; error: string };

/**
 * Assemble the signed body for a broker-tier snapshot.
 *
 * `instruments` maps ticker → what Yahoo says about it (sector, what a fund
 * holds); it is descriptive metadata about instruments, not a claim about the
 * account, so it need not come from the broker. Positions whose currency we cannot convert
 * are reported in `skipped` rather than silently valued at zero: a card that
 * quietly dropped a holding would understate concentration.
 */
export function buildBrokerBody(input: {
  positions: BrokerPosition[];
  rates: UsdPerUnit;
  instruments: Record<string, Instrument>;
  amounts: boolean;
  broker: string;
}): BrokerBodyResult {
  const priced: Array<{ ticker: string; currency: string; valueEur: number; costEur: number | null }> = [];
  const skipped: string[] = [];

  for (const p of input.positions) {
    // Value at market; fall back to cost so a position that the statement did
    // not price still carries its weight instead of vanishing.
    const nativeValue = p.value ?? p.cost;
    if (nativeValue == null) {
      skipped.push(p.ticker);
      continue;
    }
    const valueEur = toEur(nativeValue, p.currency, input.rates);
    if (valueEur == null || valueEur <= 0) {
      skipped.push(p.ticker);
      continue;
    }
    const costEur = p.cost != null ? toEur(p.cost, p.currency, input.rates) : null;
    priced.push({ ticker: p.ticker, currency: p.currency, valueEur, costEur });
  }

  if (priced.length === 0) {
    return { ok: false, error: "No positions could be valued in EUR" };
  }

  const spread = measureDiversification(
    priced.map((p) => {
      const known = input.instruments[p.ticker.toUpperCase()];
      return {
        ticker: p.ticker,
        valueEur: p.valueEur,
        currency: known?.currency ?? p.currency,
        sector: known?.sector ?? null,
        fund: known?.fund ?? null,
      };
    }),
  );
  const totalValue = spread.totalValueEur;

  // A positions statement carries cost basis but no cash-flow history, so the
  // money-weighted return the self tier reports cannot be computed here. What we
  // can state exactly is the unrealised return on cost — reported in `total`
  // with `irr` left null, and labelled as unrealised on the artefacts so the two
  // tiers never present different measures under the same word.
  const totalCost = priced.every((p) => p.costEur != null)
    ? priced.reduce((s, p) => s + (p.costEur ?? 0), 0)
    : null;
  const totalReturn =
    totalCost != null && totalCost > 0 ? (totalValue - totalCost) / totalCost : null;

  return {
    ok: true,
    skipped,
    body: {
      v: 1,
      tier: "broker",
      broker: input.broker,
      amounts: input.amounts,
      ...spreadFields(spread, input.amounts),
      ret: {
        total: totalReturn == null ? null : roundTo(totalReturn, 6),
        irr: null,
      },
      totals: input.amounts
        ? {
            value: roundTo(totalValue, 2),
            cost: totalCost == null ? 0 : roundTo(totalCost, 2),
            // Absent from a positions statement, so absent here. The artefacts
            // omit the line rather than printing a zero we were never told.
            realized: null,
            dividends: null,
          }
        : null,
    },
  };
}
