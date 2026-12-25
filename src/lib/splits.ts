// Shares bought before a stock split. Prices and dividends come from Yahoo in
// today's shares, but the user's file may still hold the count of the day: 10
// NVIDIA shares from 2023 are 100 since the 10:1 split of 2024.
//
// Many files are already in today's shares, and multiplying those again would
// be worse than the original error. The price paid tells the two apart: in early
// 2023 NVIDIA traded near $150, which Yahoo now shows as $15. A row at $150 is in
// the old shares, a row at $15 in today's. When the price matches neither, the
// whole ticker is left as written and reported, never guessed.
//
// Pure, and nothing here is saved: the rows in the database stay as imported.

import type { Transaction } from "./excel-parser";

export type StockSplit = { date: string; numerator: number; denominator: number };

export type SplitRefs = {
  /** Every split Yahoo lists for the ticker. */
  splits: (ticker: string) => StockSplit[];
  /** Split-adjusted close on that day, or the last one shortly before it. */
  closeOn: (ticker: string, date: string) => { close: number; currency: string } | null;
  /** US dollars per unit of the currency around that day. */
  usdPer: (currency: string, date: string) => number | null;
};

export type SplitNotice = { ticker: string; splits: StockSplit[] };

export type SplitResult<T> = {
  rows: T[];
  /** Tickers whose old share counts were brought to today's. */
  adjusted: SplitNotice[];
  /** Tickers left as written because the prices don't settle it. */
  unclear: SplitNotice[];
};

export type SplitRow = Pick<
  Transaction,
  | "ticker" | "shares" | "buyPrice" | "buyValue" | "buyDate"
  | "sellShares" | "sellPrice" | "sellValue" | "sellDate" | "currency"
>;

// How far (in logs) a price may sit from the close of the day and still match,
// and how much worse the next reading must be. 0.25 allows for a volatile day;
// a 2:1 split puts the two readings 0.69 apart.
const MATCH = 0.25;
const MARGIN = 0.2;

/**
 * How many shares each share became, or null when the event didn't change how
 * many people hold. Yahoo also lists spin-offs (GE 1.281, AT&T 1.324, Dell
 * 1.973) and small scrip issues as splits: those correct the price only, so they
 * never multiply shares. A split can come slightly off: Alphabet's 2:1 of 2014
 * is listed as 1.998.
 */
export function shareRatio(s: StockSplit): number | null {
  const r = s.numerator / s.denominator;
  if (!(r > 0) || !Number.isFinite(r)) return null;
  const up = Math.max(r, 1 / r);
  if (up < 1.25) return null;
  const nearest = up < 1.75 ? 1.5 : Math.round(up);
  if (Math.abs(up / nearest - 1) <= 0.005) return r > 1 ? nearest : 1 / nearest;
  return Math.max(s.numerator, s.denominator) <= 10 ? r : null; // 5:4, 5:2…
}

export const isShareSplit = (s: StockSplit): boolean => shareRatio(s) != null;

const product = (splits: StockSplit[]) => splits.reduce((f, s) => f * (shareRatio(s) ?? s.numerator / s.denominator), 1);
const round = (n: number) => Math.round(n * 1e8) / 1e8;

/** What to multiply the row's shares by, or null when the price can't say. */
function factorFromPrice(
  price: number,
  date: string,
  currency: string,
  ticker: string,
  splits: StockSplit[],
  refs: SplitRefs,
): number | null {
  const ref = refs.closeOn(ticker, date);
  if (!ref || !(ref.close > 0) || !(price > 0)) return null;
  let close = ref.close;
  if (ref.currency !== currency) {
    const from = refs.usdPer(ref.currency, date);
    const to = refs.usdPer(currency, date);
    if (!from || !to) return null;
    close = (close * from) / to;
  }
  // The file may be in the shares of any moment: before every split, between
  // two of them (a file kept up to date for a while), or today.
  const real = splits.filter(isShareSplit);
  const factors = [...new Set(real.map((_, i) => product(real.slice(i))).concat(1))];
  const priceOnly = product(splits.filter((s) => !isShareSplit(s) && s.date > date));
  const ranked = factors
    .map((factor) => ({
      factor,
      off: Math.min(...[1, priceOnly].map((p) => Math.abs(Math.log(price / (close * factor * p))))),
    }))
    .sort((a, b) => a.off - b.off);
  const [best, next] = ranked;
  if (best.off > MATCH || (next && next.off - best.off < MARGIN)) return null;
  return best.factor;
}

/** One side (purchase or sale) of a row. The amount counts for more than the price. */
function sideFactor(
  side: { shares: number; price: number | null; value: number | null; date: string },
  currency: string,
  ticker: string,
  splits: StockSplit[],
  refs: SplitRefs,
): number | null {
  const prices = [side.value != null && side.shares > 0 ? side.value / side.shares : null, side.price];
  const found = new Set<number>();
  for (const p of prices) {
    if (p == null || !(p > 0)) continue;
    const f = factorFromPrice(p, side.date, currency, ticker, splits, refs);
    // Price and amount that don't agree with each other settle nothing.
    if (f == null) return null;
    found.add(f);
  }
  return found.size === 1 ? [...found][0] : null;
}

const rowKey = (t: SplitRow) =>
  [t.ticker, t.shares, t.buyPrice, t.buyValue, t.buyDate, t.sellShares, t.sellPrice, t.sellValue, t.sellDate, t.currency].join("|");

function netShares(rows: SplitRow[]): { net: number; bought: number } {
  const seen = new Map(rows.map((t) => [rowKey(t), t]));
  let net = 0;
  let bought = 0;
  for (const t of seen.values()) {
    bought += t.shares;
    net += t.shares - (t.sellShares ?? 0);
  }
  return { net, bought };
}

type TickerResult<T> = { rows: T[]; verdict: "same" | "adjusted" | "unclear"; since: string };

function adjustTicker<T extends SplitRow>(rows: T[], ticker: string, refs: SplitRefs): TickerResult<T> {
  const splits = [...refs.splits(ticker)].sort((a, b) => a.date.localeCompare(b.date));
  const real = splits.filter(isShareSplit);
  const last = real.length > 0 ? real[real.length - 1].date : "";
  const dates = rows.flatMap((t) => [t.shares > 0 ? t.buyDate : null, t.sellShares ? t.sellDate : null]);
  const since = dates.filter((d): d is string => d != null && d < last).sort()[0];
  if (since == null) return { rows, verdict: "same", since: "" };

  let missing = false; // a row before a split whose price says nothing
  let undated = false;
  let changed = false;
  const out = rows.map((t) => {
    const currency = t.currency || "EUR";
    const sold = t.sellShares ?? 0;
    // A closed lot in one row nets to zero in whatever shares it was written.
    if (t.buyDate == null && t.shares > 0 && Math.abs(t.shares - sold) < 1e-9) return t;

    const read = (shares: number, price: number | null, value: number | null, date: string | null): number => {
      if (!(shares > 0)) return 1;
      if (date == null) {
        undated = true;
        return 1;
      }
      const f = sideFactor({ shares, price, value, date }, currency, ticker, splits, refs);
      if (f == null && date < last) missing = true;
      return f ?? 1;
    };
    const buy = read(t.shares, t.buyPrice, t.buyValue, t.buyDate);
    const sell = read(sold, t.sellPrice, t.sellValue, t.sellDate);
    if (buy === 1 && sell === 1) return t;
    changed = true;
    return {
      ...t,
      shares: round(t.shares * buy),
      buyPrice: t.buyPrice == null ? null : t.buyPrice / buy,
      sellShares: t.sellShares == null ? null : round(sold * sell),
      sellPrice: t.sellPrice == null ? null : t.sellPrice / sell,
    };
  });

  const before = netShares(rows);
  const after = netShares(out);
  const wasClosed = before.net <= before.bought * 1e-3;
  if (missing || (changed && undated)) {
    // Nothing to ask about a holding that is already sold.
    return { rows, verdict: wasClosed ? "same" : "unclear", since };
  }
  if (!changed) return { rows, verdict: "same", since };
  // A sale written in the old shares at a price we couldn't read would bring a
  // sold holding back, or sell more than was ever bought.
  const slack = after.bought * 1e-2;
  if (Math.abs(before.net) <= before.bought * 1e-3 && after.net > slack) return { rows, verdict: "same", since };
  if (after.net < -slack && before.net >= -before.bought * 1e-3) return { rows, verdict: "unclear", since };
  return { rows: out, verdict: "adjusted", since };
}

/**
 * The same rows, in the same order, in today's shares. Amounts paid and received
 * never change. `keyOf` turns the name in the file into the ticker `refs` knows.
 */
export function adjustForSplits<T extends SplitRow>(
  rows: T[],
  refs: SplitRefs,
  keyOf: (ticker: string) => string,
): SplitResult<T> {
  const groups = new Map<string, number[]>();
  rows.forEach((t, i) => {
    const key = keyOf(t.ticker);
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  const out = [...rows];
  const adjusted: SplitNotice[] = [];
  const unclear: SplitNotice[] = [];
  for (const [ticker, idx] of groups) {
    const result = adjustTicker(idx.map((i) => rows[i]), ticker, refs);
    if (result.verdict === "same") continue;
    const notice = {
      ticker,
      splits: refs.splits(ticker).filter((s) => isShareSplit(s) && s.date > result.since),
    };
    if (result.verdict === "unclear") {
      unclear.push(notice);
      continue;
    }
    adjusted.push(notice);
    idx.forEach((i, n) => {
      out[i] = result.rows[n];
    });
  }
  return { rows: out, adjusted, unclear };
}

/** Closes as they travel to the browser: days since 1970 and price, oldest first. */
export type CloseSeries = { currency: string; days: number[]; closes: number[] };
export type SplitHistory = {
  splits: Record<string, StockSplit[]>;
  closes: Record<string, CloseSeries>;
  /** Dollars per unit, by currency. */
  fx: Record<string, CloseSeries>;
};

const MAX_GAP_DAYS = 10; // holidays and halts; further back it is another price

function lastOn(series: CloseSeries | undefined, date: string): number | null {
  if (!series) return null;
  const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
  let lo = 0;
  let hi = series.days.length - 1;
  let at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series.days[mid] <= day) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return at >= 0 && day - series.days[at] <= MAX_GAP_DAYS ? series.closes[at] : null;
}

export function refsFromHistory(h: SplitHistory): SplitRefs {
  return {
    splits: (ticker) => h.splits[ticker] ?? [],
    closeOn: (ticker, date) => {
      const close = lastOn(h.closes[ticker], date);
      return close == null ? null : { close, currency: h.closes[ticker].currency };
    },
    usdPer: (currency, date) => (currency === "USD" ? 1 : lastOn(h.fx[currency], date)),
  };
}
