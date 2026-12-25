import { describe, expect, it } from "vitest";
import { buildBrokerBody } from "../../api/_broker-snapshot";
import { lookUpInstruments, parseInstrument } from "../../api/_instruments-core";
import { validateCanonicalBody } from "../../api/_snapshot-core";
import type { LiveCompany } from "./api";
import { cardHoldings } from "./card-holdings";
import type { Position } from "./excel-parser";
import { computeXray } from "./xray";
import { buildSnapshotBody, canonicalizeBody } from "./verify";

// Yahoo's answers, cut down to what the grade reads. The fund's holdings are
// the ones IWDA.AS showed on 2026-12-24.
const TOP: [string, number][] = [
  ["AAPL", 0.05966], ["NVDA", 0.04034], ["MSFT", 0.03969], ["AMZN", 0.02901], ["GOOGL", 0.02],
  ["AVGO", 0.01699], ["META", 0.01614], ["GOOG", 0.01583], ["TSLA", 0.01369], ["LLY", 0.01289],
];
const YAHOO: Record<string, unknown> = {
  "IWDA.AS": {
    price: { currency: "EUR" },
    quoteType: { quoteType: "ETF", longName: "iShares Core MSCI World UCITS ETF USD (Acc)" },
    topHoldings: {
      stockPosition: 0.9971,
      holdings: TOP.map(([symbol, holdingPercent]) => ({ symbol, holdingName: symbol, holdingPercent })),
      sectorWeightings: [{ technology: 0.3 }, { financial_services: 0.2 }, { healthcare: 0.5 }],
    },
  },
  "AGGH.AS": {
    price: { currency: "EUR" },
    quoteType: { quoteType: "ETF", longName: "iShares Core Global Aggregate Bond UCITS ETF" },
    topHoldings: { stockPosition: 0, holdings: [] },
  },
  // Trades in dollars, reports in euros.
  ASML: {
    price: { currency: "USD" },
    financialData: { financialCurrency: "EUR" },
    assetProfile: { sector: "Technology" },
    quoteType: { quoteType: "EQUITY", longName: "ASML Holding N.V." },
  },
};
const VALUES: Record<string, number> = { "IWDA.AS": 6000, "AGGH.AS": 1000, ASML: 3000 };
const tickers = Object.keys(VALUES);

const position = (ticker: string) =>
  ({ ticker, shares: 1, totalCost: 900, avgCost: 900, realizedPL: 0 }) as Position;
const company = (ticker: string): LiveCompany => {
  const { currency, sector, fund } = parseInstrument(ticker, YAHOO[ticker]);
  return {
    ticker,
    price: VALUES[ticker],
    currency,
    quoteCurrency: "EUR",
    fundamentals: { sector, trailingPe: null } as LiveCompany["fundamentals"],
    fund,
  };
};

function selfReport(companies = tickers.map(company) as (LiveCompany | null)[]) {
  const holdings = cardHoldings({
    positions: tickers.map(position),
    companies,
    quotes: {},
    fxRates: { EUR: 1.1 },
    fundamentals: {},
  });
  return computeXray({ holdings, txns: [], dividends: [], interests: [] });
}

describe("the grade on a card", () => {
  it("is the X-ray's, funds opened", () => {
    const r = selfReport();
    // Written out as the X-ray page builds it.
    const page = computeXray({
      holdings: tickers.map((t) => ({
        ticker: t, shares: 1, costEur: 900, avgCostEur: 900, realizedPlEur: 0,
        marketValueEur: VALUES[t], currency: company(t).currency,
        sector: company(t).fundamentals.sector, trailingPe: null,
        fund: parseInstrument(t, YAHOO[t]).fund,
      })),
      txns: [], dividends: [], interests: [],
    });
    const body = buildSnapshotBody({ report: r, amounts: false });
    expect([body.score, body.grade]).toEqual([page.score, page.grade]);
    expect(body.score).toBeGreaterThan(selfReport(tickers.map(() => null)).score);
    expect(body.holdingsCount).toBe(3);
    expect(body.funds).toEqual({
      open: 1, shut: 1, companies: page.companyCount, estimated: 1, unplaced: 0,
    });
  });

  it("is the same on a broker card", async () => {
    const yahoo = { quoteSummary: async (t: string) => YAHOO[t] };
    const { instruments, unread } = await lookUpInstruments(yahoo, tickers);
    expect(unread).toEqual([]);
    const broker = buildBrokerBody({
      positions: tickers.map((t) => ({
        ticker: t, currency: "EUR", quantity: 1, value: VALUES[t], cost: 900,
      })),
      rates: { EUR: 1.1 },
      instruments,
      amounts: false,
      broker: "ibkr",
    });
    if (!broker.ok) return expect.fail("expected ok");
    const self = buildSnapshotBody({ report: selfReport(), amounts: false });
    const { score, grade, conc, regions, sectors, holdings, funds } = self;
    expect(broker.body).toMatchObject({ score, grade, conc, regions, sectors, holdings, funds });
    expect(
      validateCanonicalBody(canonicalizeBody(broker.body), { allowBrokerTier: true }).tier,
    ).toBe("broker");
  });

  it("never rounds a floor up", () => {
    const report = selfReport();
    report.concentration = { ...report.concentration, effectiveN: 11.9999 };
    expect(buildSnapshotBody({ report, amounts: false }).conc.effN).toBe(11.999);
  });
});

describe("the signed funds summary", () => {
  it("survives the canonical string and the signing gate", () => {
    const body = buildSnapshotBody({ report: selfReport(), amounts: false });
    const canonical = canonicalizeBody(body);
    expect(JSON.parse(canonical).funds).toEqual(body.funds);
    expect(validateCanonicalBody(canonical).tier).toBe("self");
    const bad = canonical.replace('"open":1', '"open":-1');
    expect(() => validateCanonicalBody(bad)).toThrow(/funds/);
  });

  it("is left out of a portfolio without funds", () => {
    const report = { ...selfReport(), funds: [], lookedThrough: false };
    expect(canonicalizeBody(buildSnapshotBody({ report, amounts: false }))).not.toContain("funds");
  });
});

describe("lookUpInstruments", () => {
  it("reports what Yahoo did not answer, or not in time", async () => {
    const yahoo = {
      quoteSummary: (t: string) =>
        t === "SLOW" ? new Promise(() => {}) : t === "BAD" ? Promise.reject(new Error("404")) : Promise.resolve(YAHOO[t]),
    };
    const r = await lookUpInstruments(yahoo, ["ASML", "BAD", "SLOW"], 20);
    expect(Object.keys(r.instruments)).toEqual(["ASML"]);
    expect(r.unread).toEqual(["BAD", "SLOW"]);
  });
});

describe("cardHoldings", () => {
  it("leaves a position at cost rather than read dollars as euros", () => {
    const [h] = cardHoldings({
      positions: [position("AAPL")],
      companies: [null],
      quotes: { AAPL: { price: 200, currency: "USD" } as never },
      fxRates: {},
      fundamentals: {},
    });
    expect(h.marketValueEur).toBeNull();
  });
});
