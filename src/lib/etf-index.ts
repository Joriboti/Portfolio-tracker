// Which countries an ETF invests in.
//
// Yahoo does not publish it, so it comes from src/data/etf-countries.ts: the
// full portfolios that US-registered funds file with the SEC (Form N-PORT),
// summed by country by scripts/build-etf-countries.mjs. European (UCITS) funds
// file nothing there, so they borrow the figures of the US fund that follows the
// same index, or the closest one. That is an estimate and is shown as one.

import data from "../data/etf-countries.js";
import { canOpen, type FundData } from "./lookthrough.js";
import type { Region, Slice } from "./xray-core.js";

export type CountryProfile = {
  /** Ticker and name of the US fund the figures come from. */
  fund: string;
  fundName: string;
  /** Date of the reported portfolio, YYYY-MM-DD. */
  asOf: string;
  /** ISO country → share of the fund's stocks. Sums to 1. */
  countries: Record<string, number>;
};
export type CountryData = Record<string, CountryProfile>;

const DATA = (data as { indexes: CountryData }).indexes;

// Index phrase → key in the data file. First match wins.
const INDEXES: [RegExp, string][] = [
  [/\bMSCI (ACWI|All Country World)( Investable Market)?\b/i, "msci-acwi"],
  [/\bFTSE (All[- ]World|Global All[- ]Cap)\b|\bTotal World Stock\b/i, "ftse-global"],
  [/\bMSCI World\b/i, "msci-world"],
  [/\bS&P 500\b/i, "sp-500"],
  [/\bNASDAQ[- ]?100\b/i, "nasdaq-100"],
  [/\bMSCI (EM|Emerging Markets)\b/i, "msci-em"],
  [/\bFTSE Emerging Markets\b/i, "ftse-em"],
  [/\bMSCI Europe\b/i, "msci-europe"],
  [/\bSTOXX Europe 600\b|\bFTSE Developed Europe\b/i, "ftse-europe"],
  [/\bMSCI Japan\b/i, "msci-japan"],
];

// Words that do not change what a fund holds. Any OTHER word left next to the
// index name (Information Technology, Small Cap, ex USA, ESG, Value…) means a
// different portfolio, so the match is refused instead of guessed.
const NEUTRAL = new Set(
  (
    "ishares core vanguard amundi lyxor xtrackers spdr state street invesco hsbc ubs bnp paribas easy " +
    "ii iii iv v prime swap eqqq imi index tracker trust fund funds etf etfs ucits plc public limited company " +
    "usd eur gbp chf a acc accumulating accumulation dist distributing distribution inc d c 1c 1d 2c 2d " +
    "hedged unhedged shares share class stock de ie lu solutions l g legal general"
  ).split(" "),
);

/** The key of the index a fund follows, or null when we are not sure. */
export function indexForFund(name: string): string | null {
  for (const [re, key] of INDEXES) {
    if (!re.test(name)) continue;
    const rest = name
      .replace(re, " ")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w && !NEUTRAL.has(w));
    return rest.length === 0 ? key : null;
  }
  return null;
}

export type FundCountries = CountryProfile & {
  /** False when the figures belong to another fund on a similar index. */
  exact: boolean;
};

export function countriesForFund(
  ticker: string,
  name: string,
  indexes: CountryData = DATA,
): FundCountries | null {
  const own = Object.values(indexes).find((p) => p.fund === ticker.trim().toUpperCase());
  if (own) return { ...own, exact: true };
  const key = indexForFund(name);
  const p = key ? indexes[key] : undefined;
  return p ? { ...p, exact: false } : null;
}

const EUROPE =
  "AT BE BG CH CY CZ DE DK EE ES FI FO FR GR HR HU IE IM IS IT JE GG LI LT LU LV MC MT NL NO PL PT RO SE SI SK";
const ASIA = "AU BD CN HK ID IN JP KR LK MO MY NZ PH PK SG TH TW VN";
const COUNTRY_REGION: Record<string, Region> = {
  US: "US",
  GB: "UK",
  ...Object.fromEntries(EUROPE.split(" ").map((c) => [c, "Europe" as const])),
  ...Object.fromEntries(ASIA.split(" ").map((c) => [c, "Asia" as const])),
};

/** Group countries into the X-ray's regions. */
export function regionsFromCountries(countries: Record<string, number>): Slice[] {
  const map = new Map<string, number>();
  for (const [c, w] of Object.entries(countries)) {
    const r = COUNTRY_REGION[c] ?? "Other";
    map.set(r, (map.get(r) ?? 0) + w);
  }
  return [...map].map(([key, weight]) => ({ key, weight })).sort((a, b) => b.weight - a.weight);
}

/** Yahoo's view of a fund plus the country split we keep ourselves. */
export function withCountries(
  ticker: string,
  live: Pick<FundData, "name" | "stock" | "top" | "sectors">,
): FundData {
  const c = canOpen({ ...live, regions: null }) ? countriesForFund(ticker, live.name) : null;
  if (!c) return { ...live, regions: null };
  return {
    ...live,
    regions: regionsFromCountries(c.countries),
    countries: c.countries,
    countrySource: { fundName: c.fundName, asOf: c.asOf, exact: c.exact },
  };
}
