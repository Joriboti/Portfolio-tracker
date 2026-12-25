// Free cash flow for the valuation models. NOT a route (underscore prefix).
// Shared by the live company lookup (fundamentals-get) and the weekly
// fundamentals refresh (_fundamentals-core), so both give the same number.
//
// Yahoo's own `financialData.freeCashflow` is not used. It is a "levered"
// figure on a definition Yahoo does not publish and it can be nowhere near the
// accounts: in December 2026 it said 3.0 B for Microsoft, whose last four
// quarters add up to 60.0 B, and a negative number for Alphabet, which had
// generated 19.7 B.

import { freeCashflowApplies, trailingFreeCashflow, type DatedValue } from "../src/lib/trailing.js";

type SqlClient = (
  strings: TemplateStringsArray,
  ...params: unknown[]
) => Promise<unknown>;

type ModuleOpts = { validateResult?: boolean };
export type YahooFcfClient = {
  fundamentalsTimeSeries: (
    symbol: string,
    opts: { period1: string; type: string; module: string },
    m?: ModuleOpts,
  ) => Promise<Array<Record<string, unknown>>>;
  chart: (
    symbol: string,
    opts: { period1: Date; period2: Date; interval: string },
    m?: ModuleOpts,
  ) => Promise<{ quotes?: Array<{ close?: number | null }> }>;
};

const DAY = 24 * 3600 * 1000;

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}

type Periods = { quarters: DatedValue[]; annual: DatedValue[] };

// Markets that quote in a sub-unit of the major currency (London in pence).
// Mirrors SUB_UNITS in src/lib/money.ts and SUB_UNIT_TO_MAJOR in prices-update.
const SUB_UNIT_TO_MAJOR: Record<string, { major: string; divisor: number }> = {
  GBp: { major: "GBP", divisor: 100 },
  GBX: { major: "GBP", divisor: 100 },
  ZAc: { major: "ZAR", divisor: 100 },
  ILA: { major: "ILS", divisor: 100 },
};
export function normaliseSubUnit(
  price: number,
  currency: string | null,
): { price: number; currency: string } | null {
  if (!currency) return null;
  const conv = SUB_UNIT_TO_MAJOR[currency];
  return conv ? { price: price / conv.divisor, currency: conv.major } : { price, currency };
}

/** The statements already on file (filled by the company pages). */
async function storedPeriods(sql: SqlClient, symbol: string): Promise<Periods> {
  try {
    const rows = (await sql`
      SELECT period_end::text AS period_end, period_type, data->>'fcf' AS fcf
      FROM financial_statements
      WHERE ticker = ${symbol} AND data->>'fcf' IS NOT NULL
    `) as Array<{ period_end: string; period_type: string; fcf: string }>;
    const of = (type: string) =>
      rows
        .filter((r) => r.period_type === type)
        .map((r) => ({ periodEnd: r.period_end, value: num(r.fcf) }));
    return { quarters: of("q"), annual: of("a") };
  } catch {
    // The table is created lazily by the first company page.
    return { quarters: [], annual: [] };
  }
}

async function yahooPeriods(
  yahoo: YahooFcfClient,
  symbol: string,
  type: "quarterly" | "annual",
): Promise<DatedValue[]> {
  try {
    const rows = await yahoo.fundamentalsTimeSeries(
      symbol,
      { period1: "2016-01-01", type, module: "cash-flow" },
      { validateResult: false },
    );
    const out: DatedValue[] = [];
    for (const r of rows) {
      const d = r.date instanceof Date ? r.date : new Date(String(r.date));
      if (Number.isNaN(d.getTime())) continue;
      const ocf = num(r.operatingCashFlow);
      const capex = num(r.capitalExpenditure); // negative outflow
      out.push({
        periodEnd: d.toISOString().slice(0, 10),
        value:
          num(r.freeCashFlow) ?? (ocf != null && capex != null ? ocf + capex : null),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Latest {from}→{to} rate, or null. */
async function spotRate(
  yahoo: YahooFcfClient,
  from: string,
  to: string,
): Promise<number | null> {
  try {
    const period2 = new Date();
    const r = await yahoo.chart(
      `${from}${to}=X`,
      { period1: new Date(period2.getTime() - 14 * DAY), period2, interval: "1d" },
      { validateResult: false },
    );
    const closes = (r.quotes ?? []).map((q) => num(q.close)).filter((c) => c != null);
    return closes[closes.length - 1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Twelve months of free cash flow in the currency the share is QUOTED in, so
 * that dividing by the share count gives something comparable with the price:
 * TSMC files in TWD and trades in USD. Null rather than a figure in the wrong
 * currency when there is no rate, and null for banks.
 */
export async function loadFreeCashflow(opts: {
  sql: SqlClient | null;
  yahoo: YahooFcfClient;
  symbol: string;
  industry: string | null;
  filingCurrency: string | null;
  /** Major unit: GBP, never GBp. */
  quoteCurrency: string | null;
  now?: number;
}): Promise<number | null> {
  const { sql, yahoo, symbol, industry, filingCurrency, quoteCurrency } = opts;
  const now = opts.now ?? Date.now();
  if (!freeCashflowApplies(industry)) return null;

  let found = null;
  if (sql) {
    const stored = await storedPeriods(sql, symbol);
    found = trailingFreeCashflow(stored.quarters, stored.annual, now);
  }
  if (!found) {
    const quarters = await yahooPeriods(yahoo, symbol, "quarterly");
    found =
      trailingFreeCashflow(quarters, [], now) ??
      trailingFreeCashflow([], await yahooPeriods(yahoo, symbol, "annual"), now);
  }
  if (!found) return null;
  if (!filingCurrency || !quoteCurrency || filingCurrency === quoteCurrency) {
    return found.value;
  }
  const rate = await spotRate(yahoo, filingCurrency, quoteCurrency);
  return rate == null ? null : found.value * rate;
}
