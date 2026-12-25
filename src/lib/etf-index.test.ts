import { describe, expect, it } from "vitest";
import { countriesForFund, indexForFund, regionsFromCountries } from "./etf-index";
import { parseNport } from "../../scripts/nport.mjs";
import data from "@/data/etf-countries.json";

describe("indexForFund", () => {
  // Names exactly as Yahoo writes them.
  it.each([
    ["iShares Core MSCI World UCITS ETF USD (Acc)", "msci-world"],
    ["State Street SPDR MSCI World UCITS ETF", "msci-world"],
    ["Vanguard FTSE All-World UCITS ETF USD Accumulation", "ftse-global"],
    ["State Street SPDR MSCI All Country World Investable Market UCITS ETF", "msci-acwi"],
    ["iShares Core S&P 500 UCITS ETF USD (Acc)", "sp-500"],
    ["Invesco EQQQ NASDAQ-100 UCITS ETF", "nasdaq-100"],
    ["iShares Core MSCI EM IMI UCITS ETF USD (Acc)", "msci-em"],
    ["Amundi Core Stoxx Europe 600 UCITS ETF Acc", "ftse-europe"],
  ])("%s → %s", (name, key) => expect(indexForFund(name)).toBe(key));

  it.each([
    "Xtrackers MSCI World Information Technology UCITS ETF 1C",
    "iShares MSCI World Small Cap UCITS ETF USD (Acc)",
    "Xtrackers MSCI World ex USA UCITS ETF 1C",
    "iShares MSCI World Quality Factor UCITS ETF",
    "iShares STOXX Europe 600 Banks UCITS ETF",
    "iShares MSCI EM ex-China UCITS ETF",
    "Invesco Physical Gold ETC",
  ])("refuses %s", (name) => expect(indexForFund(name)).toBeNull());
});

describe("countriesForFund", () => {
  const p = { fund: "URTH", fundName: "iShares MSCI World ETF", asOf: "2026-08-31", countries: { US: 1 } };
  it("tells a fund's own filing from a borrowed one", () => {
    const idx = { "msci-world": p };
    expect(countriesForFund("URTH", "iShares MSCI World ETF", idx)?.exact).toBe(true);
    expect(countriesForFund("IWDA.AS", "iShares Core MSCI World UCITS ETF", idx)?.exact).toBe(false);
    expect(countriesForFund("CSPX.L", "iShares Core S&P 500 UCITS ETF", idx)).toBeNull();
  });
});

it("regionsFromCountries groups and sorts", () => {
  expect(regionsFromCountries({ US: 0.5, JP: 0.125, FR: 0.125, DE: 0.125, GB: 0.0625, CA: 0.0625 })).toEqual([
    { key: "US", weight: 0.5 },
    { key: "Europe", weight: 0.25 },
    { key: "Asia", weight: 0.125 },
    { key: "UK", weight: 0.0625 },
    { key: "Other", weight: 0.0625 },
  ]);
});

it("the committed country data adds up", () => {
  const indexes = data.indexes as Record<string, { countries: Record<string, number>; asOf: string }>;
  for (const [key, p] of Object.entries(indexes)) {
    expect(Object.values(p.countries).reduce((t, w) => t + w, 0), key).toBeCloseTo(1, 2);
    expect(p.asOf, key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }
});

it("parseNport places Cayman-registered companies where they trade", () => {
  const sec = (value: number, currency: string) =>
    `<invstOrSec><valUSD>${value}</valUSD>${currency}<assetCat>EC</assetCat><invCountry>KY</invCountry></invstOrSec>`;
  const r = parseNport(
    sec(50, `<currencyConditional curCd="HKD" exchangeRt="7.8"/>`) +
      sec(25, `<currencyConditional curCd="TWD" exchangeRt="31"/>`) +
      sec(25, "<curCd>USD</curCd>"),
  );
  expect(r.countries).toEqual({ CN: 0.5, TW: 0.25, KY: 0.25 });
});

it("parseNport sums long equity by country", () => {
  const sec = (value: number, cat: string, country: string) =>
    `<invstOrSec><name>X</name><valUSD>${value}</valUSD><pctVal>1</pctVal><assetCat>${cat}</assetCat><invCountry>${country}</invCountry></invstOrSec>`;
  const r = parseNport(
    `<edgarSubmission><seriesId>S1</seriesId><repPdDate>2026-08-31</repPdDate><invstOrSecs>` +
      sec(60, "EC", "US") + sec(15, "EC", "US") + sec(25, "EP", "JP") +
      sec(500, "STIV", "US") + sec(-10, "EC", "FR") +
      `</invstOrSecs></edgarSubmission>`,
  );
  expect(r).toEqual({ asOf: "2026-08-31", seriesId: "S1", holdings: 3, countries: { US: 0.75, JP: 0.25 } });
});
