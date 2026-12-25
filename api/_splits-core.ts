// Where the split adjustment (src/lib/splits.ts) gets its facts: the splits and
// daily closes Yahoo gives, kept in two shared tables with no user data. The
// transactions themselves are never rewritten.

import {
  adjustForSplits,
  isShareSplit,
  type CloseSeries,
  type SplitHistory,
  type SplitNotice,
  type SplitRefs,
  type SplitRow,
  type StockSplit,
} from "../src/lib/splits.js";
import { storageKey, type SqlClient } from "./_ticker-resolve.js";

const SUB_UNIT_TO_MAJOR: Record<string, { major: string; divisor: number }> = {
  GBp: { major: "GBP", divisor: 100 },
  ZAc: { major: "ZAR", divisor: 100 },
  ILA: { major: "ILS", divisor: 100 },
};

const HISTORY_START = "2010-01-01";
const DAY_MS = 86_400_000;

type YahooDate = Date | string;
export type SplitChart = {
  meta?: { currency?: string | null };
  quotes?: Array<{ date: YahooDate; close?: number | null }>;
  events?: { splits?: Array<{ date: YahooDate; numerator: number; denominator: number }> };
};
export type ChartClient = {
  chart: (symbol: string, opts: Record<string, unknown>) => Promise<unknown>;
};

const isoDay = (d: YahooDate) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);
const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
const isoFromDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

export function parseSplitChart(chart: SplitChart): { splits: StockSplit[]; closes: CloseSeries } {
  const splits = (chart.events?.splits ?? [])
    .filter((s) => s.date && s.numerator > 0 && s.denominator > 0)
    .map((s) => ({ date: isoDay(s.date), numerator: s.numerator, denominator: s.denominator }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const raw = chart.meta?.currency ?? "USD";
  const unit = SUB_UNIT_TO_MAJOR[raw] ?? { major: raw, divisor: 1 };
  const byDay = new Map<number, number>();
  for (const q of chart.quotes ?? []) {
    if (!q.date || !q.close || !(q.close > 0)) continue;
    byDay.set(dayNumber(isoDay(q.date)), Number((q.close / unit.divisor).toPrecision(6)));
  }
  const days = [...byDay.keys()].sort((a, b) => a - b);
  return { splits, closes: { currency: unit.major, days, closes: days.map((d) => byDay.get(d)!) } };
}

const fxSymbol = (currency: string) => `${currency}USD=X`;

async function fetchFx(yahoo: ChartClient, currency: string): Promise<CloseSeries> {
  const chart = (await yahoo.chart(fxSymbol(currency), { period1: HISTORY_START })) as SplitChart;
  return parseSplitChart(chart).closes;
}

/** The live version, for portfolios that aren't in an account. Only tickers come in. */
export async function fetchSplitHistory(
  yahoo: ChartClient,
  tickers: string[],
  symbolOf: (ticker: string) => string | null,
): Promise<SplitHistory> {
  const out: SplitHistory = { splits: {}, closes: {}, fx: {} };
  await Promise.all(
    tickers.map(async (ticker) => {
      const symbol = symbolOf(ticker);
      if (!symbol) return;
      try {
        const chart = (await yahoo.chart(symbol, { period1: HISTORY_START, events: "split" })) as SplitChart;
        const { splits, closes } = parseSplitChart(chart);
        if (!splits.some(isShareSplit)) return;
        out.splits[ticker] = splits;
        out.closes[ticker] = closes;
      } catch {
        // Unknown to Yahoo: the ticker is simply left as written.
      }
    }),
  );
  if (Object.keys(out.splits).length === 0) return out;
  const currencies = new Set(["EUR", "GBP", "CHF", ...Object.values(out.closes).map((c) => c.currency)]);
  currencies.delete("USD");
  await Promise.all(
    [...currencies].map(async (c) => {
      out.fx[c] = await fetchFx(yahoo, c).catch(() => ({ currency: "USD", days: [], closes: [] }));
    }),
  );
  return out;
}

export async function ensureSplitTables(sql: SqlClient): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS stock_splits (
      ticker      TEXT PRIMARY KEY,
      splits      JSONB NOT NULL DEFAULT '[]',
      currency    TEXT,
      checked_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS split_closes (
      ticker      TEXT NOT NULL,
      day         DATE NOT NULL,
      close       NUMERIC(20, 8) NOT NULL,
      PRIMARY KEY (ticker, day)
    )
  `;
}

async function saveCloses(sql: SqlClient, ticker: string, series: CloseSeries, after: string | null) {
  const from = after ? dayNumber(after) : -Infinity;
  const keep = series.days.map((d, i) => [d, series.closes[i]]).filter(([d]) => d > from);
  if (keep.length === 0) return;
  await sql`
    INSERT INTO split_closes (ticker, day, close)
    SELECT ${ticker}, d::date, c::numeric
    FROM unnest(${keep.map(([d]) => isoFromDay(d))}::text[], ${keep.map(([, c]) => c)}::numeric[]) AS u(d, c)
    ON CONFLICT (ticker, day) DO UPDATE SET close = EXCLUDED.close
  `;
}

const lastDay = async (sql: SqlClient, ticker: string) =>
  ((await sql`
    SELECT to_char(MAX(day), 'YYYY-MM-DD') AS last FROM split_closes WHERE ticker = ${ticker}
  `) as Array<{ last: string | null }>)[0]?.last ?? null;

/** Exchange rates for the days people bought. Skipped while the stored ones are recent. */
export async function saveSplitFx(sql: SqlClient, yahoo: ChartClient, currencies: string[]): Promise<void> {
  const weekAgo = isoFromDay(Math.floor(Date.now() / DAY_MS) - 7);
  await Promise.all(
    [...new Set(currencies)]
      .filter((c) => c !== "USD")
      .map(async (c) => {
        const last = await lastDay(sql, fxSymbol(c));
        if (last && last >= weekAgo) return;
        await saveCloses(sql, fxSymbol(c), await fetchFx(yahoo, c), last);
      }),
  );
}

/** Stores what a chart says about splits. Returns the currency if there are any. */
export async function saveSplits(sql: SqlClient, ticker: string, chart: SplitChart): Promise<string | null> {
  const { splits, closes } = parseSplitChart(chart);
  const real = splits.some(isShareSplit);
  if (real) {
    const prev = (await sql`SELECT splits FROM stock_splits WHERE ticker = ${ticker}`) as Array<{
      splits: StockSplit[];
    }>;
    const ids = (list: StockSplit[]) => list.map((s) => `${s.date} ${s.numerator}:${s.denominator}`).join();
    // A new split restates every earlier close, so all of them are written again.
    const same = prev.length > 0 && ids(prev[0].splits) === ids(splits);
    await saveCloses(sql, ticker, closes, same ? await lastDay(sql, ticker) : null);
  }
  await sql`
    INSERT INTO stock_splits (ticker, splits, currency, checked_at)
    VALUES (${ticker}, ${JSON.stringify(splits)}::jsonb, ${closes.currency}, NOW())
    ON CONFLICT (ticker) DO UPDATE
      SET splits = EXCLUDED.splits, currency = EXCLUDED.currency, checked_at = NOW()
  `;
  return real ? closes.currency : null;
}

/** Yahoo had no answer: don't ask again until tomorrow, and keep what we knew. */
export async function markSplitsChecked(sql: SqlClient, tickers: string[]): Promise<void> {
  if (tickers.length === 0) return;
  await sql`
    INSERT INTO stock_splits (ticker)
    SELECT DISTINCT t FROM unnest(${tickers}::text[]) AS u(t)
    ON CONFLICT (ticker) DO UPDATE SET checked_at = NOW()
  `;
}

type RawRow = Record<string, unknown> & { ticker: string };

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};

export type SplitNotices = {
  adjusted: SplitNotice[];
  unclear: SplitNotice[];
  /** Tickers whose splits nobody has looked up in the last day. */
  pending: string[];
};

/**
 * A user's rows, straight from the database, in today's shares. Every route that
 * reads transactions goes through here, so they all count the same shares. Any
 * failure (tables not created yet) returns the rows as they are.
 */
export async function inTodaysShares<T extends RawRow>(
  sql: SqlClient,
  rows: T[],
): Promise<{ rows: T[]; splits: SplitNotices }> {
  const dated = rows.filter((r) => r.buyDate || r.sellDate);
  const names = [...new Set(dated.map((r) => r.ticker))];
  const untouched = { rows, splits: { adjusted: [], unclear: [], pending: names } };
  if (names.length === 0) return untouched;
  try {
    const known = (await sql`
      SELECT ticker, splits, currency, checked_at > NOW() - INTERVAL '1 day' AS fresh
      FROM stock_splits WHERE ticker = ANY(${[...new Set(names.map(storageKey))]}::text[])
    `) as Array<{ ticker: string; splits: StockSplit[]; currency: string | null; fresh: boolean }>;
    const byTicker = new Map(known.map((k) => [k.ticker, k]));
    const pending = names.filter((n) => !byTicker.get(storageKey(n))?.fresh);

    const relevant = dated.filter((r) => byTicker.get(storageKey(r.ticker))?.splits.some(isShareSplit));
    if (relevant.length === 0) return { rows, splits: { adjusted: [], unclear: [], pending } };

    const wanted = new Set<string>();
    for (const r of relevant) {
      const key = storageKey(r.ticker);
      const currencies = [String(r.currency || "EUR"), byTicker.get(key)?.currency ?? "USD"].filter((c) => c !== "USD");
      for (const d of [r.buyDate, r.sellDate]) {
        if (!d) continue;
        for (const s of [key, ...currencies.map(fxSymbol)]) wanted.add(`${s}|${d}`);
      }
    }
    const pairs = [...wanted].map((w) => w.split("|"));
    const found = (await sql`
      SELECT w.t AS ticker, w.d AS day, c.close
      FROM unnest(${pairs.map((p) => p[0])}::text[], ${pairs.map((p) => p[1])}::text[]) AS w(t, d)
      CROSS JOIN LATERAL (
        SELECT close FROM split_closes
        WHERE ticker = w.t AND day <= w.d::date AND day >= w.d::date - 10
        ORDER BY day DESC LIMIT 1
      ) c
    `) as Array<{ ticker: string; day: string; close: string | number }>;
    const closes = new Map(found.map((f) => [`${f.ticker}|${f.day}`, num(f.close)]));

    const refs: SplitRefs = {
      splits: (t) => byTicker.get(t)?.splits ?? [],
      closeOn: (t, d) => {
        const close = closes.get(`${t}|${d}`);
        return close == null ? null : { close, currency: byTicker.get(t)?.currency ?? "USD" };
      },
      usdPer: (c, d) => (c === "USD" ? 1 : (closes.get(`${fxSymbol(c)}|${d}`) ?? null)),
    };
    // Postgres sends numbers as text.
    const typed = rows.map((r) => ({
      ticker: r.ticker,
      shares: num(r.shares) ?? 0,
      buyPrice: num(r.buyPrice),
      buyValue: num(r.buyValue),
      buyDate: (r.buyDate as string | null) ?? null,
      sellShares: num(r.sellShares),
      sellPrice: num(r.sellPrice),
      sellValue: num(r.sellValue),
      sellDate: (r.sellDate as string | null) ?? null,
      currency: (r.currency as string | null) ?? null,
    })) satisfies SplitRow[];
    const result = adjustForSplits(typed, refs, storageKey);
    return {
      rows: rows.map((r, i) => {
        if (result.rows[i] === typed[i]) return r;
        const { shares, buyPrice, sellShares, sellPrice } = result.rows[i];
        return { ...r, shares, buyPrice, sellShares, sellPrice };
      }),
      splits: { adjusted: result.adjusted, unclear: result.unclear, pending },
    };
  } catch (e) {
    console.warn("split adjustment skipped", (e as Error).message);
    return untouched;
  }
}
