// What a fund holds, read from Yahoo's quoteSummary modules. Pure: the caller
// does the fetch. Yahoo publishes the ten largest holdings and the sector split
// for most ETFs, European UCITS ones included, but no country breakdown (that
// comes from src/data/etf-countries.json).

export type FundInfo = {
  name: string;
  /** Share of the fund in stocks, 0..1; null when Yahoo does not say. */
  stock: number | null;
  /** Largest holdings, sorted desc. Weights are fractions of the whole fund. */
  top: { symbol: string; name: string; weight: number }[];
  /** Sector mix under the same names Yahoo gives single companies. Sums to 1. */
  sectors: { key: string; weight: number }[];
};

const SECTOR_NAMES: Record<string, string> = {
  realestate: "Real Estate",
  consumer_cyclical: "Consumer Cyclical",
  basic_materials: "Basic Materials",
  consumer_defensive: "Consumer Defensive",
  technology: "Technology",
  communication_services: "Communication Services",
  financial_services: "Financial Services",
  utilities: "Utilities",
  industrials: "Industrials",
  energy: "Energy",
  healthcare: "Healthcare",
};

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
function num(v: unknown): number | null {
  const raw = v && typeof v === "object" && "raw" in v ? (v as Rec).raw : v;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

/** Null when the symbol is not a fund (a company, a currency, a coin). */
export function parseFund(qs: { quoteType?: unknown; topHoldings?: unknown }): FundInfo | null {
  const qt = rec(qs.quoteType);
  const name = String(qt.longName ?? qt.shortName ?? "").trim();
  // Exchange-traded commodities and notes (physical gold, bitcoin) come back as
  // EQUITY, but they are no more a company than an ETF is.
  const isFund =
    qt.quoteType === "ETF" || qt.quoteType === "MUTUALFUND" || /\bET[CNP]s?\b/.test(name);
  if (!isFund) return null;

  const th = rec(qs.topHoldings);
  const top = list(th.holdings)
    .map(rec)
    .map((h) => ({
      symbol: String(h.symbol ?? "").trim().toUpperCase(),
      name: String(h.holdingName ?? h.symbol ?? "").trim(),
      weight: num(h.holdingPercent) ?? 0,
    }))
    .filter((h) => h.weight > 0 && (h.symbol || h.name))
    .map((h) => ({ ...h, symbol: h.symbol || h.name.toUpperCase() }))
    .sort((a, b) => b.weight - a.weight);

  const raw = list(th.sectorWeightings)
    .flatMap((o) => Object.entries(rec(o)))
    .map(([k, v]) => ({ key: SECTOR_NAMES[k] ?? k, weight: num(v) ?? 0 }))
    .filter((s) => s.weight > 0);
  const total = raw.reduce((s, x) => s + x.weight, 0);
  const sectors = raw
    .map((s) => ({ key: s.key, weight: s.weight / total }))
    .sort((a, b) => b.weight - a.weight);

  return { name, stock: num(th.stockPosition), top, sectors };
}
