// A holding measured against its own past: its P/E against its five-year
// average, and its price against its 200-session average. Pure, and shared with
// the serverless function that fetches the figures, hence the .js imports.

import { epsPoints, median, peSeries, quoteConverter } from "./pe-history.js";
import type { CompanyStatements } from "./statements.js";
import type { FundData } from "./lookthrough.js";

export const SESSIONS = 200;
/** Three years of weeks with a profit. An average over less is not a habit. */
const MIN_PE_WEEKS = 156;
/** Closer to its average than this counts as being at it. */
const NEAR = 0.01;

export type TrendSignal = { price: number; average: number; asOf: string };
export type RatingSignal = {
  now: number;
  average: number;
  median: number;
  /** Years between the first and the last week measured. */
  years: number;
};

export type HoldingSignals = {
  ticker: string;
  symbol: string;
  /** Reporting currency; decides the region of a ticker without a suffix. */
  currency: string | null;
  sector: string | null;
  fund: Omit<FundData, "regions"> | null;
  trend: TrendSignal | null;
  rating: RatingSignal | null;
};

/** `closes` ascending. Null until there are 200 sessions to average. */
export function trendSignal(closes: { date: string; close: number }[]): TrendSignal | null {
  if (closes.length < SESSIONS) return null;
  const window = closes.slice(-SESSIONS);
  const last = window[SESSIONS - 1];
  return {
    price: last.close,
    average: window.reduce((s, c) => s + c.close, 0) / SESSIONS,
    asOf: last.date,
  };
}

/**
 * The same weekly P/E series as the company page, reduced to today's figure and
 * its averages. `reportedPe` is the one the market data provider gives: when the
 * two disagree badly, or it gives none (losses), a filing is missing or in
 * another unit, and nothing is said.
 */
export function ratingSignal(
  data: Pick<CompanyStatements, "prices" | "quarters" | "annual" | "panel" | "fx">,
  reportedPe: number | null,
): RatingSignal | null {
  const points = peSeries(data.prices, data.quarters, epsPoints(data.annual), quoteConverter(data));
  const last = points[points.length - 1];
  if (points.length < MIN_PE_WEEKS || last.date !== data.prices[data.prices.length - 1].date) {
    return null;
  }
  if (reportedPe == null || reportedPe <= 0) return null;
  const gap = last.value / reportedPe;
  if (gap < 0.7 || gap > 1 / 0.7) return null;
  const values = points.map((p) => p.value);
  return {
    now: last.value,
    average: values.reduce((s, v) => s + v, 0) / values.length,
    median: median(values)!,
    years: (Date.parse(last.date) - Date.parse(points[0].date)) / (365.25 * 86_400_000),
  };
}

export type Verdict = "below" | "near" | "above";

export const distance = (now: number, average: number): number => now / average - 1;

function verdict(d: number): Verdict {
  return d < -NEAR ? "below" : d > NEAR ? "above" : "near";
}

export const trendVerdict = (s: TrendSignal): Verdict => verdict(distance(s.price, s.average));

/**
 * "skewed" is below the average but not below the median: a few weeks at a huge
 * P/E, when profits nearly vanished, pull the average up, and being under it
 * says little. Uber at 36 has an average of 42 and a median of 18.
 */
export function ratingVerdict(s: RatingSignal): Verdict | "skewed" {
  const v = verdict(distance(s.now, s.average));
  return v === "below" && s.now >= s.median ? "skewed" : v;
}
