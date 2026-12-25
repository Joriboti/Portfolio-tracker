// "Last twelve months" over a list of quarterly rows, and the free cash flow
// built on it. Imports nothing, so the serverless functions can share it with
// the pages (same arrangement as xray-core.ts).
//
// The rows are not a clean run of four per year. Yahoo and SEC EDGAR are merged
// into one table, which leaves share-count-only rows dated at a filing's cover
// page, the same quarter filed under two dates a few days apart, and now and
// then a quarter with a figure missing. Adding up "the last four rows" is wrong
// in all three cases.

const DAY = 24 * 3600 * 1000;
/** Two period ends this close are one quarter reported twice. */
const SAME_PERIOD_DAYS = 20;
/** Fiscal calendars with 12- and 17-week quarters stay inside this. */
const MIN_QUARTER_DAYS = 70;
const MAX_QUARTER_DAYS = 125;
/** Older than this, a "last twelve months" no longer describes today. */
const MAX_TTM_AGE_DAYS = 200;
const MAX_ANNUAL_AGE_DAYS = 500;

export type DatedValue = { periodEnd: string; value: number | null };
export type TrailingSum = { value: number; periodEnd: string };

/**
 * Sum of the latest four quarters that report the figure, or null unless they
 * are four different, consecutive quarters.
 */
export function trailingSum(rows: DatedValue[]): TrailingSum | null {
  const picked: Array<{ t: number; periodEnd: string; value: number }> = [];
  const sorted = rows
    .filter((r): r is { periodEnd: string; value: number } => r.value != null)
    .map((r) => ({ ...r, t: Date.parse(r.periodEnd) }))
    .filter((r) => Number.isFinite(r.t))
    .sort((a, b) => b.t - a.t);
  for (const r of sorted) {
    const next = picked[picked.length - 1];
    if (next) {
      const gap = (next.t - r.t) / DAY;
      if (gap <= SAME_PERIOD_DAYS) continue;
      if (gap < MIN_QUARTER_DAYS || gap > MAX_QUARTER_DAYS) return null;
    }
    picked.push(r);
    if (picked.length === 4) {
      return {
        value: picked.reduce((s, p) => s + p.value, 0),
        periodEnd: picked[0].periodEnd,
      };
    }
  }
  return null;
}

/**
 * Twelve months of free cash flow (operating cash flow less capital
 * expenditure) from the company's own statements: the last four quarters, or
 * the last full year when the quarters are incomplete — which is every company
 * that only files its cash flow twice a year. Null when neither is recent.
 */
export function trailingFreeCashflow(
  quarters: DatedValue[],
  annual: DatedValue[],
  now: number,
): TrailingSum | null {
  const age = (periodEnd: string) => (now - Date.parse(periodEnd)) / DAY;
  const ttm = trailingSum(quarters);
  if (ttm && age(ttm.periodEnd) <= MAX_TTM_AGE_DAYS) return ttm;
  let last: TrailingSum | null = null;
  for (const r of annual) {
    if (r.value == null) continue;
    if (!last || r.periodEnd > last.periodEnd) {
      last = { value: r.value, periodEnd: r.periodEnd };
    }
  }
  return last && age(last.periodEnd) <= MAX_ANNUAL_AGE_DAYS ? last : null;
}

/**
 * Shares behind the quoted price, in units of the quoted share.
 *
 * Yahoo's `sharesOutstanding` counts one class only: Alphabet's 5.9 B are the
 * class A shares, less than half the company. Market capitalisation covers
 * every class, so dividing it by the price gives the count that matches a
 * company-wide figure. For an ADR it also comes out in ADRs, not in ordinary
 * shares. Both arguments must be in the same major currency unit.
 */
export function sharesBehindPrice(
  marketCap: number | null,
  price: number | null,
  sharesOutstanding: number | null,
): number | null {
  if (marketCap != null && marketCap > 0 && price != null && price > 0) {
    return marketCap / price;
  }
  return sharesOutstanding;
}

/**
 * A bank's operating cash flow is mostly deposits and loans moving, so "free
 * cash flow" says nothing about what it earns (JPMorgan's is −84 B in a year it
 * made record profits). No figure is better than that one.
 */
export function freeCashflowApplies(industry: string | null): boolean {
  return !/^banks\b/i.test(industry ?? "");
}
