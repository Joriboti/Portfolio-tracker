// Opens the ETFs of a portfolio and measures it by the companies underneath.
//
// We only know a fund's largest holdings (ten, from Yahoo), not all of them.
// What we do know about the rest is that none of them can be bigger than the
// smallest one listed. That is enough for a floor on how spread out the fund is,
// so nothing here has to be guessed: the real number of companies is always at
// least the one reported.

import { herfindahl, type Slice } from "./xray-core.js";

export type FundHolding = { symbol: string; name: string; weight: number };
export type FundData = {
  name: string;
  stock: number | null;
  top: FundHolding[];
  sectors: Slice[];
  /** Region split, or null when we have no country data for this fund. */
  regions: Slice[] | null;
  /** Where the country figures come from, for the note under the chart. */
  countrySource?: { fundName: string; asOf: string; exact: boolean };
  countries?: Record<string, number>;
};

// Below this a fund is a mix (stocks and bonds) that the score, which is about
// companies, cannot describe.
const MIN_STOCK = 0.9;

/** Whether we can see enough of a fund to measure it by what it holds. */
export function canOpen(f: FundData): boolean {
  if (f.stock == null || f.stock < MIN_STOCK || f.top.length === 0) return false;
  // A fund of funds lists other ETFs; those are not companies.
  return !f.top.some((h) => /\b(ETF|UCITS|Index Fund)\b/i.test(h.name));
}

export type Company = { symbol: string; name: string; weight: number };
export type Exposure = {
  /** Known companies and unopened positions, sorted desc. */
  companies: Company[];
  hhi: number; // at most this
  effectiveN: number; // at least this
  count: number; // at least this
  top1: number;
  top3: number;
};

/** `positions` carry portfolio weights that sum to 1. */
export function lookThrough(
  positions: { ticker: string; weight: number; fund?: FundData | null }[],
): Exposure {
  const map = new Map<string, Company>();
  const add = (symbol: string, name: string, weight: number) => {
    const c = map.get(symbol);
    if (c) c.weight += weight;
    else map.set(symbol, { symbol, name, weight });
  };
  let rest = 0; // portfolio weight in fund holdings we cannot name
  // Per opened fund: what it names, and the most any other holding can weigh.
  const opened: { named: Set<string>; cap: number }[] = [];
  let fundFloor = 0; // the fewest companies the broadest fund can hold
  for (const p of positions) {
    if (p.weight <= 0) continue;
    if (!p.fund || !canOpen(p.fund)) {
      add(p.ticker.toUpperCase(), p.fund?.name || p.ticker, p.weight);
      continue;
    }
    // Leveraged or rounded figures can add up to a little over 100%.
    const sum = p.fund.top.reduce((s, h) => s + h.weight, 0);
    const scale = p.weight / Math.max(1, sum);
    for (const h of p.fund.top) add(h.symbol, h.name, h.weight * scale);
    const unnamed = Math.max(0, 1 - sum);
    // Under a tenth of a percent is rounding, not another company.
    if (unnamed <= 0.001) continue;
    const smallest = Math.min(unnamed, p.fund.top[p.fund.top.length - 1].weight);
    rest += p.weight * unnamed;
    opened.push({ named: new Set(p.fund.top.map((h) => h.symbol)), cap: p.weight * smallest });
    fundFloor = Math.max(fundFloor, p.fund.top.length + Math.ceil(unnamed / smallest - 1e-9));
  }
  const companies = [...map.values()].sort((a, b) => b.weight - a.weight);
  // Two funds may hold the same unnamed company, so their caps add up; and a
  // company we do name may also sit, unnamed, in a fund that does not list it.
  const cap = opened.reduce((s, f) => s + f.cap, 0);
  const overlap = companies.reduce(
    (s, c) => s + c.weight * opened.reduce((x, f) => x + (f.named.has(c.symbol) ? 0 : f.cap), 0),
    0,
  );
  const hhi = Math.min(1, herfindahl(companies.map((c) => c.weight)) + 2 * overlap + rest * cap);
  return {
    companies,
    hhi,
    effectiveN: hhi > 0 ? 1 / hhi : 0,
    count: Math.max(companies.length, fundFloor),
    top1: companies[0]?.weight ?? 0,
    top3: companies.slice(0, 3).reduce((s, c) => s + c.weight, 0),
  };
}
