import { normalizeTicker, type Transaction, type Dividend, type Interest, type WealthEntry, type DividendEvent } from "./excel-parser";
import { adjustForSplits, refsFromHistory, type SplitHistory, type SplitNotice, type SplitResult } from "./splits";
import type { ValuationModel } from "./scenarioValuation";
import { getAuthToken } from "./auth";

export type PriceQuote = {
  ticker: string;
  price: number;
  currency: string;
  asOf: string;
};

// ── Who the API thinks is calling ────────────────────────────────────────────
// Authenticated calls carry `Authorization: Bearer <jwt>`: the session JWT the
// Neon Auth client holds, which api/_auth.ts verifies against the auth server's
// key set. It replaces an `x-user-id` header that no route verified — the id
// was whatever the caller typed.
//
// The old header is no longer sent and the server no longer accepts it.
// `lastAuth` records how the server identified the latest call, for /debug.

/** How the server identified the most recent authenticated call. */
export type AuthReport = {
  /** "jwt" = verified session. */
  via: string | null;
  /** Why the JWT was not used, when it was not. */
  jwtError: string | null;
  /** Whether this browser had a session token to send at all. */
  tokenSent: boolean;
};

let lastAuth: AuthReport | null = null;
export function getLastAuth(): AuthReport | null {
  return lastAuth;
}

const TOKEN_TIMEOUT_MS = 5000;

/**
 * The session JWT, or null. Never throws and never hangs: if the auth client is
 * slow or broken the call still goes out and comes back as a readable 401,
 * rather than freezing the dashboard waiting for a token.
 */
async function sessionToken(): Promise<string | null> {
  try {
    return await Promise.race([
      getAuthToken(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), TOKEN_TIMEOUT_MS)),
    ]);
  } catch {
    return null;
  }
}

async function jsonFetch<T>(
  url: string,
  init: RequestInit & { userId?: string } = {},
): Promise<T> {
  const { userId, headers, ...rest } = init;
  let token: string | null = null;
  const send = async () => {
    token = userId ? await sessionToken() : null;
    return fetch(url, {
      ...rest,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(headers ?? {}),
      },
    });
  };
  let res = await send();
  // One retry on 401: the JWT lives ~15 minutes, so a tab left open long enough
  // presents an expired one. getAuthToken() reads through the session cache,
  // so by now it has rotated; retrying once turns a spurious "signed out" into
  // an invisible refresh, while a genuinely rejected token still surfaces.
  if (res.status === 401 && userId) res = await send();
  if (userId) {
    lastAuth = {
      via: res.headers.get("x-auth-via"),
      jwtError: res.headers.get("x-auth-jwt-error"),
      tokenSent: token != null,
    };
  }
  if (!res.ok) {
    let message = `API ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) message = `${message}: ${data.error}`;
    } catch {
      try {
        const text = await res.text();
        if (text) message = `${message}: ${text.slice(0, 200)}`;
      } catch {
        /* ignore */
      }
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

// Postgres NUMERIC values come back as strings from the Neon HTTP driver.
// We coerce them here so downstream math doesn't accidentally do string
// concatenation and produce NaN.
function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}
function numReq(v: unknown): number {
  return num(v) ?? 0;
}

const foreign = (c: string | null | undefined) => (c && c !== "EUR" ? c : null);

function normaliseTransaction(t: Transaction): Transaction {
  return {
    ...t,
    shares: numReq(t.shares),
    buyPrice: num(t.buyPrice),
    buyValue: num(t.buyValue),
    sellShares: num(t.sellShares),
    sellPrice: num(t.sellPrice),
    sellValue: num(t.sellValue),
    result: num(t.result),
    // EUR is the book currency, written as "no currency" on the client.
    currency: foreign(t.currency),
    buyFees: num(t.buyFees),
    sellFees: num(t.sellFees),
  };
}

function normaliseDividend(d: Dividend): Dividend {
  return {
    ...d,
    amount: numReq(d.amount),
    currency: foreign(d.currency),
    gross: num(d.gross),
    withholding: num(d.withholding),
  };
}

function normaliseInterest(i: Interest): Interest {
  return { ...i, amount: numReq(i.amount), currency: foreign(i.currency) };
}

function normaliseWealth(w: WealthEntry): WealthEntry {
  return { ...w, value: numReq(w.value) };
}

function normaliseQuote(q: PriceQuote): PriceQuote {
  return { ...q, price: numReq(q.price) };
}

function normaliseDividendEvent(e: DividendEvent): DividendEvent {
  return { ...e, amount: numReq(e.amount) };
}

// Why a ticker has no price: never quoted on purpose, or searched for and not
// found. Either way the row must say so rather than show a blank or a zero.
export type PriceUnavailableReason = "skipped" | "unresolved";

export async function getPrices(tickers: string[]): Promise<{
  quotes: PriceQuote[];
  fxRates: Record<string, number>;
  unavailable: Record<string, PriceUnavailableReason>;
}> {
  if (tickers.length === 0) return { quotes: [], fxRates: {}, unavailable: {} };
  const params = new URLSearchParams({ symbols: tickers.join(",") });
  const data = await jsonFetch<{
    quotes: PriceQuote[];
    fxRates?: Record<string, number>;
    unavailable?: Record<string, PriceUnavailableReason>;
  }>(`/api/prices-current?${params.toString()}`);
  return {
    quotes: data.quotes.map(normaliseQuote),
    fxRates: data.fxRates ?? {},
    unavailable: data.unavailable ?? {},
  };
}

export function importPortfolio(
  userId: string,
  payload: {
    transactions: Transaction[];
    dividends: Dividend[];
    interests: Interest[];
    wealth: WealthEntry[];
  },
): Promise<{ ok: true; counts?: Record<string, number> }> {
  return jsonFetch("/api/portfolio-import", {
    method: "POST",
    body: JSON.stringify(payload),
    userId,
  });
}

// ── Broker connections ───────────────────────────────────────────────────────

export type BrokerConnection = {
  id: string;
  broker: "ibkr";
  /** The last characters of the account number. */
  label: string | null;
  lastError: string | null;
  notices: Array<{ code: string; list?: string }>;
  historyDone: boolean;
  historyFrom: string | null;
  lastSyncAt: string | null;
  trades: number;
  dividends: number;
};
type BrokerResult = { connections: BrokerConnection[]; more?: boolean; id?: string; error?: string | null };

const brokerPost = (userId: string, action: string, body: unknown) =>
  jsonFetch<BrokerResult>(`/api/portfolio-import?broker=${action}`, {
    method: "POST",
    body: JSON.stringify(body),
    userId,
  });

/** Whether the server can keep credentials encrypted, and sync every day. */
export function brokersAvailable(): Promise<{ available: boolean; daily: boolean }> {
  return jsonFetch("/api/portfolio-import?broker=available");
}
export async function listBrokers(userId: string): Promise<BrokerConnection[]> {
  return (await jsonFetch<BrokerResult>("/api/portfolio-import?broker=list", { userId })).connections;
}
export function connectIbkr(userId: string, token: string, queryId: string): Promise<BrokerResult> {
  return brokerPost(userId, "connect", { broker: "ibkr", token, queryId });
}
/** One step of a sync. Call again while `more` is true. */
export function syncBroker(userId: string, id: string): Promise<BrokerResult> {
  return brokerPost(userId, "sync", { id });
}
export function disconnectBroker(userId: string, id: string, rows: "keep" | "delete"): Promise<BrokerResult> {
  return brokerPost(userId, "disconnect", { id, rows });
}

export type TickerSearchResult = {
  symbol: string;
  name: string;
  exchange: string | null;
  type: string | null;
};

// Ticker autocomplete for the manual "Add holding" form. Served by
// fundamentals-get's `?search=` mode (folded in to stay under the Hobby plan's
// serverless-function limit).
export async function searchTickers(query: string): Promise<TickerSearchResult[]> {
  const q = query.trim();
  if (q.length === 0) return [];
  const params = new URLSearchParams({ search: q });
  const data = await jsonFetch<{ results: TickerSearchResult[] }>(
    `/api/fundamentals-get?${params.toString()}`,
  );
  return data.results ?? [];
}

// Append a single manually-entered holding to the existing portfolio (does NOT
// replace it — uses portfolio-import's append mode).
export function addHolding(
  userId: string,
  txn: Transaction,
): Promise<{ ok: true; counts?: Record<string, number> }> {
  return jsonFetch("/api/portfolio-import", {
    method: "POST",
    body: JSON.stringify({ transactions: [txn], append: true }),
    userId,
  });
}

// Append several transactions at once (append mode) — used to add the portfolio
// made without an account to one that already has its own.
export function appendHoldings(
  userId: string,
  txns: Transaction[],
): Promise<{ ok: true; counts?: Record<string, number> }> {
  return jsonFetch("/api/portfolio-import", {
    method: "POST",
    body: JSON.stringify({ transactions: txns, append: true }),
    userId,
  });
}

export type RenameTickerResult = {
  ok: true;
  from: string;
  to: string;
  renamed: { transactions: number; dividends: number };
};

// Re-point a holding at a different market symbol — the fix for a broker Excel
// that names a company something Yahoo doesn't know. Rewrites the user's own
// rows (transactions, dividends and the saved valuation model); the shared
// price caches are keyed by ticker, so a price + history refresh afterwards
// fills the new symbol in.
export function renameTicker(
  userId: string,
  from: string,
  to: string,
): Promise<RenameTickerResult> {
  return jsonFetch("/api/portfolio-import", {
    method: "POST",
    body: JSON.stringify({ rename: { from, to } }),
    userId,
  });
}

export type PortfolioSplits = {
  adjusted: SplitNotice[];
  unclear: SplitNotice[];
  /** Tickers whose splits have to be looked up (refreshDividends does it). */
  pending: string[];
};

/** Transactions come in today's shares: see api/_splits-core.ts. */
export async function getPortfolio(userId: string): Promise<{
  transactions: Transaction[];
  dividends: Dividend[];
  interests: Interest[];
  wealth: WealthEntry[];
  dividendEvents: DividendEvent[];
  lastPriceUpdate: string | null;
  splits: PortfolioSplits;
}> {
  const data = await jsonFetch<{
    transactions: Transaction[];
    dividends: Dividend[];
    interests: Interest[];
    wealth: WealthEntry[];
    dividendEvents: DividendEvent[];
    lastPriceUpdate: string | null;
    splits?: PortfolioSplits;
  }>("/api/portfolio-get", { userId });
  return {
    transactions: (data.transactions ?? []).map(normaliseTransaction),
    dividends: (data.dividends ?? []).map(normaliseDividend),
    interests: (data.interests ?? []).map(normaliseInterest),
    wealth: (data.wealth ?? []).map(normaliseWealth),
    dividendEvents: (data.dividendEvents ?? []).map(normaliseDividendEvent),
    lastPriceUpdate: data.lastPriceUpdate,
    splits: data.splits ?? { adjusted: [], unclear: [], pending: [] },
  };
}

export type TickerResolution = {
  ticker: string;
  symbol: string | null;
  status: "static" | "cached" | "search" | "unresolved" | "skipped";
  name: string | null;
};

export type RefreshPricesResult = {
  ok: boolean;
  updated: number;
  tickers: number;
  fxOk: number;
  /** The prices this call just wrote — so rows can update without a re-read. */
  quotes: PriceQuote[];
  unresolved: Array<{ ticker: string; status: string }>;
  fxRates: Record<string, number>;
  skipped?: string[];
  errors?: string[];
  elapsed?: string;
};

// Manual trigger of the price-update endpoint. With no `symbols` it refreshes
// every ticker of the user's portfolio in one call; with `symbols` only those
// (the dashboard sends its tickers in parallel chunks so rows fill in as they
// arrive). `fx` asks for the FX pairs too — once per refresh is enough.
export async function refreshPrices(
  userId: string,
  opts: { symbols?: string[]; fx?: boolean } = {},
): Promise<RefreshPricesResult> {
  const params = new URLSearchParams();
  if (opts.symbols && opts.symbols.length > 0) params.set("symbols", opts.symbols.join(","));
  if (opts.fx) params.set("fx", "1");
  const qs = params.toString();
  const data = await jsonFetch<RefreshPricesResult>(
    `/api/prices-update${qs ? `?${qs}` : ""}`,
    { method: "GET", userId },
  );
  return {
    ...data,
    quotes: (data.quotes ?? []).map(normaliseQuote),
    unresolved: data.unresolved ?? [],
    fxRates: data.fxRates ?? {},
  };
}

// Match the portfolio's broker tickers to Yahoo symbols (static map → cache →
// Yahoo search) without quoting anything. The upload flow's "resolving
// tickers" phase; whatever it can't match comes back in `unresolved`.
export async function resolveTickers(
  userId: string,
  tickers: string[],
): Promise<{ resolution: TickerResolution[]; unresolved: TickerResolution[] }> {
  if (tickers.length === 0) return { resolution: [], unresolved: [] };
  const params = new URLSearchParams({ mode: "resolve", symbols: tickers.join(",") });
  const data = await jsonFetch<{ resolution?: TickerResolution[] }>(
    `/api/prices-update?${params.toString()}`,
    { method: "GET", userId },
  );
  const resolution = data.resolution ?? [];
  return { resolution, unresolved: resolution.filter((r) => !r.symbol) };
}

/** Dividends and splits. With `symbols`, only for those tickers. */
export function refreshDividends(
  userId: string,
  symbols: string[] = [],
): Promise<{ ok: boolean; tickersWithDividends?: number; totalEvents?: number }> {
  const qs = symbols.length > 0 ? `?${new URLSearchParams({ symbols: symbols.join(",") })}` : "";
  return jsonFetch(`/api/dividends-update${qs}`, { method: "GET", userId });
}

// The endpoint reads the first 40 tickers of a request and ignores the rest.
const SPLITS_PER_REQUEST = 40;

/**
 * Rows that never went through an account (trial, X-ray file), in today's
 * shares. Only the tickers leave the browser. If the lookup fails the rows come
 * back as they were written.
 */
export async function splitAdjusted(txns: Transaction[]): Promise<SplitResult<Transaction>> {
  const same = { rows: txns, adjusted: [], unclear: [] };
  const tickers = [
    ...new Set(txns.filter((t) => t.buyDate || t.sellDate).map((t) => normalizeTicker(t.ticker))),
  ].sort();
  if (tickers.length === 0) return same;
  try {
    const history: SplitHistory = { splits: {}, closes: {}, fx: {} };
    for (let i = 0; i < tickers.length; i += SPLITS_PER_REQUEST) {
      const params = new URLSearchParams({
        splits: tickers.slice(i, i + SPLITS_PER_REQUEST).join(","),
      });
      const part = await jsonFetch<SplitHistory>(`/api/fundamentals-get?${params.toString()}`);
      Object.assign(history.splits, part.splits);
      Object.assign(history.closes, part.closes);
      Object.assign(history.fx, part.fx);
    }
    return adjustForSplits(txns, refsFromHistory(history), normalizeTicker);
  } catch {
    return same;
  }
}

export type AnalyticsMetrics = {
  weeks: number;
  beta: number;
  alpha: number;
  sharpe: number;
  volatility: number;
  maxDrawdown: number;
  rSquared: number;
  portfolioAnnualReturn: number;
  marketAnnualReturn: number;
};

export type AnalyticsResponse = {
  ok: boolean;
  ready: boolean;
  metrics?: AnalyticsMetrics | null;
  excludedTickers?: string[];
  includedTickers?: string[];
  includedWeight?: number;
  benchmark?: string;
  riskFreeRate?: number;
  reason?: string;
  /** Absent from a server one deploy behind. */
  risk?: import("./risk").PortfolioRisk | null;
};

export function getAnalytics(
  userId: string,
  riskFreeRate?: number,
): Promise<AnalyticsResponse> {
  const qs =
    riskFreeRate != null && Number.isFinite(riskFreeRate)
      ? `?rf=${encodeURIComponent(String(riskFreeRate))}`
      : "";
  return jsonFetch<AnalyticsResponse>(`/api/analytics${qs}`, { userId });
}

export function refreshHistoricalPrices(
  userId: string,
): Promise<{ ok: boolean; tickersDone?: number; totalRows?: number; elapsed?: string }> {
  return jsonFetch("/api/historical-backfill", { method: "GET", userId });
}

export type YearReturn = {
  year: number;
  startValue: number;
  endValue: number;
  netFlow: number;
  gain: number;
  returnPct: number | null;
  partial: boolean;
};

export type PerformanceResponse = {
  ok: boolean;
  ready: boolean;
  reason?: string;
  baseCurrency?: string;
  firstYear?: number | null;
  years?: YearReturn[];
};

// Value-based annual return (Modified Dietz), reconstructed server-side from
// the historical price + FX tables. Complements the exact euros-realised
// figures computed on the frontend (src/lib/performance.ts).
export function getPerformance(userId: string): Promise<PerformanceResponse> {
  return jsonFetch<PerformanceResponse>("/api/performance", { userId });
}

export type HistoryPoint = {
  date: string; // yyyy-mm-dd
  value: number; // portfolio market value, EUR
  netCapital: number; // cumulative buys − sells up to date, EUR
  pnl: number; // value − netCapital
};

export type PortfolioHistoryResponse = {
  ok: boolean;
  ready: boolean;
  reason?: string;
  baseCurrency?: string;
  firstTxnDate?: string | null;
  series?: HistoryPoint[];
  // S&P 500 path scaled to the initial net capital, for visual comparison.
  benchmark?: Array<{ date: string; value: number }> | null;
  warnings?: string[];
};

// Weekly portfolio value vs. net contributed capital since inception,
// reconstructed server-side from historical prices + FX (as-of alignment).
export function getPortfolioHistory(
  userId: string,
): Promise<PortfolioHistoryResponse> {
  return jsonFetch<PortfolioHistoryResponse>("/api/portfolio-history", { userId });
}

export type Fundamentals = {
  ticker: string;
  trailingPe: number | null;
  forwardPe: number | null;
  priceToBook: number | null;
  roe: number | null;
  profitMargin: number | null;
  debtToEquity: number | null;
  dividendYield: number | null;
  marketCap: number | null;
  eps: number | null;
  forwardEps: number | null;
  // DCF inputs, absolute values; null when not reported.
  /** Last twelve months from the statements, in the QUOTE currency. */
  freeCashflow: number | null;
  /** Every share class, in units of the quoted share (market cap / price). */
  sharesOutstanding: number | null;
  // Debt and cash stay in the company's financial currency.
  totalDebt: number | null;
  totalCash: number | null;
  sector: string | null;
  industry: string | null;
  currency: string | null;
  /** Company website, used to derive a logo domain on the dashboard. */
  website: string | null;
  updatedAt: string | null;
};

function normaliseFundamentals(f: Fundamentals): Fundamentals {
  return {
    ...f,
    ticker: f.ticker.toUpperCase(),
    trailingPe: num(f.trailingPe),
    forwardPe: num(f.forwardPe),
    priceToBook: num(f.priceToBook),
    roe: num(f.roe),
    profitMargin: num(f.profitMargin),
    debtToEquity: num(f.debtToEquity),
    dividendYield: num(f.dividendYield),
    marketCap: num(f.marketCap),
    eps: num(f.eps),
    forwardEps: num(f.forwardEps),
    freeCashflow: num(f.freeCashflow),
    sharesOutstanding: num(f.sharesOutstanding),
    totalDebt: num(f.totalDebt),
    totalCash: num(f.totalCash),
  };
}

// Cached per-company fundamentals (PER, P/B, ROE, …) for the given position
// tickers. Empty when the fundamentals table hasn't been filled yet.
export async function getFundamentals(
  tickers: string[],
): Promise<Record<string, Fundamentals>> {
  if (tickers.length === 0) return {};
  const params = new URLSearchParams({ tickers: tickers.join(",") });
  const data = await jsonFetch<{ fundamentals: Fundamentals[] }>(
    `/api/fundamentals-get?${params.toString()}`,
  );
  const map: Record<string, Fundamentals> = {};
  for (const f of data.fundamentals ?? []) {
    const n = normaliseFundamentals(f);
    map[n.ticker] = n;
  }
  return map;
}

export type LiveCompany = {
  ticker: string;
  /** Latest price, in `quoteCurrency` (major units — pence already /100). */
  price: number | null;
  /** The currency the statements are reported in (an ADR's home currency). */
  currency: string | null;
  /** The currency the share trades in. Use THIS to convert `price`. */
  quoteCurrency: string | null;
  fundamentals: Fundamentals;
  /** What it holds, when the symbol is a fund. Null for a company. */
  fund?: LiveFund | null;
};

export type LiveFund = {
  name: string;
  stock: number | null;
  top: { symbol: string; name: string; weight: number }[];
  sectors: { key: string; weight: number }[];
};

// Live full fundamentals + price for an arbitrary symbol (not necessarily in
// the user's portfolio) — powers the "Explore" page's valuation models. Served
// by fundamentals-get's `?quote=` mode (folded in to stay under the Hobby
// plan's serverless-function limit). Returns null when Yahoo has no data.
export async function getLiveCompany(ticker: string): Promise<LiveCompany | null> {
  const q = ticker.trim().toUpperCase();
  if (q.length === 0) return null;
  const params = new URLSearchParams({ quote: q });
  const data = await jsonFetch<{
    company: {
      ticker: string;
      price: unknown;
      currency: string | null;
      quoteCurrency?: string | null;
      fundamentals: Fundamentals;
      fund?: LiveFund | null;
    } | null;
  }>(`/api/fundamentals-get?${params.toString()}`);
  if (!data.company) return null;
  return {
    ticker: data.company.ticker.toUpperCase(),
    price: num(data.company.price),
    currency: data.company.currency,
    // A server one deploy behind sends no quoteCurrency; the filing currency
    // is then the best available label, as before.
    quoteCurrency: data.company.quoteCurrency ?? data.company.currency,
    fundamentals: normaliseFundamentals(data.company.fundamentals),
    fund: data.company.fund ?? null,
  };
}

// Quarterly/annual statements + panel extras for the company dashboard
// ("Resum" tab on /explore/:ticker). Served by fundamentals-get's
// `?statements=` mode (folded in — 12-function limit). Types live in
// src/lib/statements.ts next to the display math.
export async function getStatements(
  ticker: string,
): Promise<import("./statements").CompanyStatements | null> {
  const q = ticker.trim().toUpperCase();
  if (q.length === 0) return null;
  const params = new URLSearchParams({ statements: q });
  const data = await jsonFetch<
    { ticker: string | null } & import("./statements").CompanyStatements
  >(`/api/fundamentals-get?${params.toString()}`);
  if (!data.ticker) return null;
  return {
    ticker: data.ticker,
    panel: data.panel ?? null,
    prices: data.prices ?? [],
    // Left undefined rather than defaulted to []: for an ADR the two are
    // opposite answers. An empty series says "same currency, nothing to
    // convert"; absent says "these figures cannot be compared to this price
    // yet", and the P/E charts draw nothing rather than a number thirty times
    // out. Older cached payloads carry no `fx` at all, and that is the case
    // this distinction exists for.
    fx: data.fx,
    quarters: data.quarters ?? [],
    annual: data.annual ?? [],
  };
}

/** One holding against its own averages. Null when the ticker has no market symbol. */
export async function getHoldingSignals(
  ticker: string,
): Promise<import("./signals").HoldingSignals | null> {
  const params = new URLSearchParams({ signals: ticker.trim().toUpperCase() });
  const data = await jsonFetch<{ signals: import("./signals").HoldingSignals | null }>(
    `/api/fundamentals-get?${params.toString()}`,
  );
  return data.signals ?? null;
}

export type FundamentalsRefreshResult = {
  ok: boolean;
  tickers?: number;
  refreshed?: number;
  errors?: string[];
  exhausted?: boolean;
  elapsed?: string;
};

// Manual trigger of the fundamentals refresh. Serial with per-ticker delay,
// time-budgeted server-side: if the portfolio is large, call again to
// continue (stale-first ordering makes repeated calls converge).
export function refreshFundamentals(
  userId: string,
): Promise<FundamentalsRefreshResult> {
  return jsonFetch("/api/fundamentals-get?refresh=1", { method: "GET", userId });
}

// Load the saved scenario valuation model for one holding, or null when the
// user hasn't created one yet.
export async function getScenarioModel(
  userId: string,
  ticker: string,
): Promise<ValuationModel | null> {
  const params = new URLSearchParams({ ticker });
  const data = await jsonFetch<{ model: ValuationModel | null }>(
    `/api/scenarios?${params.toString()}`,
    { userId },
  );
  return data.model ?? null;
}

export type SotpLiveQuote = {
  ticker: string;
  marketCap: number | null;
  price: number | null;
  currency: string | null;
};

// Live market caps for the Sum-of-the-Parts / NAV valuation. Hits Yahoo
// directly (the stakes aren't in the user's own portfolio), returning one row
// per requested sub-holding ticker; a bad symbol comes back with null figures.
// Served by fundamentals-get's `?live=` mode (folded in to stay under the
// Hobby plan's serverless-function limit).
// No client for `?median=1` any more. The rating charts used to draw the
// median multiple across every company this site covers as a second benchmark;
// they now read each company against its own median and its own mean, which is
// the question those charts are actually asked. The API mode stays — it is one
// branch of an existing function and costs nothing unused.

export async function getSotpQuotes(
  tickers: string[],
): Promise<Record<string, SotpLiveQuote>> {
  const list = tickers.map((t) => t.trim().toUpperCase()).filter(Boolean);
  if (list.length === 0) return {};
  const params = new URLSearchParams({ live: list.join(",") });
  const data = await jsonFetch<{ quotes: SotpLiveQuote[] }>(
    `/api/fundamentals-get?${params.toString()}`,
  );
  const map: Record<string, SotpLiveQuote> = {};
  for (const q of data.quotes ?? []) {
    map[q.ticker.toUpperCase()] = {
      ...q,
      marketCap: num(q.marketCap),
      price: num(q.price),
    };
  }
  return map;
}

// Upsert the scenario valuation model for one holding (debounced autosave).
export function saveScenarioModel(
  userId: string,
  ticker: string,
  model: ValuationModel,
): Promise<{ ok: boolean }> {
  return jsonFetch("/api/scenarios", {
    method: "PUT",
    body: JSON.stringify({ ticker, model }),
    userId,
  });
}

// --- Verified portfolio snapshots -------------------------------------------

export type SnapshotListRow = {
  code: string;
  issuedAt: string;
  tier: "self" | "broker";
  broker: string | null;
  amounts: boolean;
  digest: string;
  revokedAt: string | null;
};

export type FetchedSnapshot = SnapshotListRow & {
  /** The exact string the digest was taken over — re-hashed in the browser. */
  canonical: string;
  digestValid: boolean;
  signatureValid: boolean;
};

/** Issue a signed snapshot. `canonical` must be the string that will be
 *  digested — never a re-serialised copy of it. */
export function createSnapshot(
  userId: string,
  canonical: string,
): Promise<{ code: string; issuedAt: string; digest: string }> {
  return jsonFetch("/api/snapshots?action=create", {
    method: "POST",
    body: JSON.stringify({ canonical }),
    userId,
  });
}

/** Public read for the verify page — deliberately unauthenticated. */
export function getSnapshot(code: string): Promise<FetchedSnapshot> {
  return jsonFetch(`/api/snapshots?code=${encodeURIComponent(code)}`);
}

export function listSnapshots(userId: string): Promise<{ snapshots: SnapshotListRow[] }> {
  return jsonFetch("/api/snapshots", { userId });
}

export function revokeSnapshot(
  userId: string,
  code: string,
): Promise<{ code: string; revokedAt: string }> {
  return jsonFetch("/api/snapshots?action=revoke", {
    method: "POST",
    body: JSON.stringify({ code }),
    userId,
  });
}

// --- Broker-verified snapshots (IBKR Flex) ----------------------------------

export type IbkrPositionPreview = {
  ticker: string;
  symbol: string;
  description: string | null;
  currency: string;
  assetCategory: string | null;
  quantity: number;
  markPrice: number | null;
  value: number | null;
  cost: number | null;
  unrealized: number | null;
};

/** Read the account's open positions so the user can check them before issuing.
 *  The token is sent for this call only — the server never stores it. */
export function fetchIbkrPositions(
  userId: string,
  token: string,
  queryId: string,
): Promise<{ account: string | null; asOf: string | null; positions: IbkrPositionPreview[] }> {
  return jsonFetch("/api/snapshots?action=ibkr-preview", {
    method: "POST",
    body: JSON.stringify({ token, queryId }),
    userId,
  });
}

/** Issue a broker-tier snapshot. The figures are derived server-side from the
 *  broker's own data, so unlike the self tier there is no body to send. */
export function createBrokerSnapshot(
  userId: string,
  token: string,
  queryId: string,
  amounts: boolean,
): Promise<{
  code: string;
  issuedAt: string;
  digest: string;
  canonical: string;
  account: string | null;
  asOf: string | null;
  skipped: string[];
  unread?: string[];
}> {
  return jsonFetch("/api/snapshots?action=broker", {
    method: "POST",
    body: JSON.stringify({ token, queryId, amounts }),
    userId,
  });
}
