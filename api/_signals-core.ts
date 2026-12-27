import type { VercelRequest, VercelResponse } from "@vercel/node";
import { parseFund } from "./_fund-core.js";
import { loadStatements } from "./_statements-core.js";
import { resolveTickers, staticSymbol, storageKey, type SqlClient } from "./_ticker-resolve.js";
import { ratingSignal, trendSignal, type HoldingSignals } from "../src/lib/signals.js";

// One holding against its own past, for the dashboard's reading of the
// portfolio. NOT a route: `?signals=TICKER` in fundamentals-get. One ticker per
// request, so that the CDN keeps a single answer for everyone who holds it.

type Rec = Record<string, unknown>;
type Client = {
  quoteSummary: (s: string, o: { modules: string[] }, m?: { validateResult?: boolean }) => Promise<Record<string, Rec | undefined>>;
  chart: (
    s: string,
    o: Rec,
    m?: { validateResult?: boolean },
  ) => Promise<{ quotes?: Array<{ date?: Date | string; close?: number | null }> }>;
};

const DAY_MS = 86_400_000;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function symbolFor(ticker: string): Promise<string | null> {
  const known = staticSymbol(ticker);
  if (known !== undefined) return known;
  if (!process.env.DATABASE_URL) return ticker;
  try {
    const mod = await import("@neondatabase/serverless");
    const sql = mod.neon(process.env.DATABASE_URL) as unknown as SqlClient;
    return (await resolveTickers(sql, null, [ticker])).get(ticker)?.symbol ?? null;
  } catch {
    return ticker;
  }
}

export async function handleSignals(req: VercelRequest, res: VercelResponse, yahoo: Client) {
  const raw = req.query.signals;
  const ticker = storageKey((Array.isArray(raw) ? raw[0] : raw) ?? "");
  const symbol = ticker ? await symbolFor(ticker) : null;
  if (!symbol) {
    res.status(200).end(JSON.stringify({ ok: true, signals: null }));
    return;
  }

  const [closes, summary] = await Promise.all([
    // 200 sessions are about 290 days; the rest is room for holidays.
    yahoo
      .chart(symbol, { period1: new Date(Date.now() - 330 * DAY_MS), interval: "1d" }, { validateResult: false })
      .then((r) =>
        (r.quotes ?? []).flatMap((q) =>
          q.date && q.close != null && q.close > 0
            ? [{ date: new Date(q.date).toISOString().slice(0, 10), close: q.close }]
            : [],
        ),
      )
      .catch(() => null),
    yahoo
      .quoteSummary(
        symbol,
        { modules: ["summaryDetail", "financialData", "assetProfile", "price", "quoteType", "topHoldings"] },
        { validateResult: false },
      )
      .catch(() => null),
  ]);

  const fund = summary ? parseFund(summary) : null;
  const isCompany = summary?.quoteType?.quoteType === "EQUITY" && !fund;
  const reportedPe = num(summary?.summaryDetail?.trailingPE);
  // Without a P/E today there is nothing to compare, so the filings are not read.
  const rating =
    isCompany && reportedPe != null
      ? await loadStatements(symbol)
          .then((s) => ratingSignal(s, reportedPe))
          .catch(() => null)
      : null;

  const signals: HoldingSignals = {
    ticker,
    symbol,
    currency: str(summary?.financialData?.financialCurrency) ?? str(summary?.price?.currency),
    sector: str(summary?.assetProfile?.sector),
    fund,
    trend: closes ? trendSignal(closes) : null,
    rating,
  };
  // An answer with a failed lookup in it is not worth keeping for hours.
  if (closes && summary) {
    res.setHeader("Cache-Control", "public, s-maxage=21600, stale-while-revalidate=21600");
  }
  res.status(200).end(JSON.stringify({ ok: true, signals }));
}
