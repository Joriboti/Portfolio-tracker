import { describe, expect, it } from "vitest";
import { canOpen, lookThrough, type FundData } from "./lookthrough";
import { computeXray, type XrayHoldingInput } from "./xray";

// Ten largest holdings and sectors of a MSCI World ETF, as Yahoo gave them on
// 2026-12-24 (IWDA.AS).
const WORLD: FundData = {
  name: "iShares Core MSCI World UCITS ETF USD (Acc)",
  stock: 0.9971,
  top: [
    ["AAPL", 0.05966], ["NVDA", 0.04034], ["MSFT", 0.03969], ["AMZN", 0.02901], ["GOOGL", 0.02],
    ["AVGO", 0.01699], ["META", 0.01614], ["GOOG", 0.01583], ["TSLA", 0.01369], ["LLY", 0.01289],
  ].map(([symbol, weight]) => ({ symbol: String(symbol), name: String(symbol), weight: Number(weight) })),
  sectors: [
    { key: "Technology", weight: 0.2876 }, { key: "Financial Services", weight: 0.1626 },
    { key: "Healthcare", weight: 0.1053 }, { key: "Industrials", weight: 0.105 },
    { key: "Consumer Cyclical", weight: 0.0925 }, { key: "Communication Services", weight: 0.0784 },
    { key: "Consumer Defensive", weight: 0.0549 }, { key: "Energy", weight: 0.0419 },
    { key: "Basic Materials", weight: 0.0303 }, { key: "Utilities", weight: 0.0256 },
    { key: "Real Estate", weight: 0.0159 },
  ],
  regions: [
    { key: "US", weight: 0.7 }, { key: "Europe", weight: 0.13 }, { key: "Asia", weight: 0.09 },
    { key: "Other", weight: 0.04 }, { key: "UK", weight: 0.04 },
  ],
};
const BONDS: FundData = { name: "Bond ETF", stock: 0, top: [], sectors: [], regions: null };

const holding = (over: Partial<XrayHoldingInput>): XrayHoldingInput => ({
  ticker: "IWDA.AS",
  shares: 1,
  costEur: 1000,
  avgCostEur: 1000,
  realizedPlEur: 0,
  marketValueEur: 1000,
  currency: "EUR",
  sector: null,
  trailingPe: null,
  ...over,
});
const xray = (...holdings: XrayHoldingInput[]) =>
  computeXray({ holdings, txns: [], dividends: [], interests: [] });
const ids = (r: ReturnType<typeof xray>) => r.flags.map((f) => f.id);

describe("a single world ETF", () => {
  it("is scored on what it holds", () => {
    const before = xray(holding({}));
    const r = xray(holding({ fund: WORLD }));
    expect(before.grade).toBe("F");
    expect(r.grade).toBe("A");
    expect(r.holdingsCount).toBe(1);
    expect(r.companyCount).toBeGreaterThan(50);
    expect(r.concentration.top1).toBeCloseTo(0.0597, 3);
    expect(r.regions[0]).toEqual({ key: "US", weight: 0.7 });
    expect(r.sectorCoverage).toBe(1);
    expect(ids(r)).toEqual([]);
  });

  it("assumes the worst when its countries are unknown", () => {
    const known = xray(holding({ fund: WORLD }));
    const r = xray(holding({ fund: { ...WORLD, regions: null } }));
    expect(r.regions).toEqual([{ key: "Unknown", weight: 1 }]);
    expect(r.scoreParts.region).toBe(0);
    expect(r.score).toBeLessThan(known.score);
    expect(r.score).toBeGreaterThanOrEqual(70);
    expect(ids(r)).toEqual(["unknownRegion"]);
  });
});

describe("mixed portfolios", () => {
  it("adds a share to the same company inside the fund", () => {
    const r = xray(
      holding({ fund: WORLD }),
      holding({ ticker: "AAPL", currency: "USD", sector: "Technology" }),
    );
    expect(r.companies[0].symbol).toBe("AAPL");
    expect(r.concentration.top1).toBeCloseTo(0.5 + 0.05966 / 2, 4);
    expect(r.regions[0].weight).toBeCloseTo(0.85, 5);
    expect(ids(r)).toContain("concentrated");
  });

  it("puts unknown countries in the largest known region for the score only", () => {
    const r = xray(
      holding({ fund: { ...WORLD, regions: null } }),
      holding({ ticker: "AAPL", currency: "USD" }),
      holding({ ticker: "SAN.MC" }),
    );
    expect(r.regions.find((x) => x.key === "Unknown")?.weight).toBeCloseTo(1 / 3, 5);
    expect(r.scoreParts.region).toBeCloseTo(1 - (4 / 9 + 1 / 9), 5);
  });

  it("keeps a bond fund as one holding and says so", () => {
    const r = xray(holding({ ticker: "BND", currency: "USD", fund: BONDS }));
    expect(r.lookedThrough).toBe(false);
    expect(r.grade).toBe("F");
    expect(r.regions).toEqual([{ key: "Unknown", weight: 1 }]);
    expect(ids(r)).toContain("closedFunds");
  });

  it("leaves a stock-only portfolio as it was", () => {
    const r = xray(holding({ ticker: "AAPL" }), holding({ ticker: "MSFT" }));
    expect(r.lookedThrough).toBe(false);
    expect(r.companyCount).toBe(2);
    expect(r.concentration.effectiveN).toBeCloseTo(2, 10);
  });
});

describe("lookThrough gives a floor", () => {
  // A made-up fund whose full portfolio we do know: 10 names at 4%, 60 at 1%.
  const all = [...Array(10).fill(0.04), ...Array(60).fill(0.01)] as number[];
  const fund: FundData = {
    name: "Test ETF",
    stock: 1,
    top: all.slice(0, 10).map((weight, i) => ({ symbol: `S${i}`, name: `S${i}`, weight })),
    sectors: [],
    regions: null,
  };
  const trueN = 1 / all.reduce((s, w) => s + w * w, 0);

  it("never claims more companies than there are", () => {
    const e = lookThrough([{ ticker: "T", weight: 1, fund }]);
    expect(e.effectiveN).toBeLessThanOrEqual(trueN);
    expect(e.count).toBeLessThanOrEqual(70);
    expect(e.count).toBeGreaterThanOrEqual(25);
  });

  it("does not count the same fund twice as more spread", () => {
    const one = lookThrough([{ ticker: "T", weight: 1, fund }]);
    const two = lookThrough([
      { ticker: "T", weight: 0.5, fund },
      { ticker: "U", weight: 0.5, fund },
    ]);
    expect(two.effectiveN).toBeCloseTo(one.effectiveN, 8);
    expect(two.count).toBe(one.count);
  });

  it("allows for a share that also sits unnamed in the fund", () => {
    const e = lookThrough([
      { ticker: "T", weight: 0.5, fund },
      { ticker: "X", weight: 0.5 },
    ]);
    // If X is one of the fund's 1% names, it really weighs 50.5%.
    const real = 1 / (0.505 ** 2 + 10 * 0.02 ** 2 + 59 * 0.005 ** 2);
    expect(e.effectiveN).toBeLessThanOrEqual(real);
  });
});

describe("canOpen", () => {
  it("needs a stock fund that lists companies", () => {
    expect(canOpen(WORLD)).toBe(true);
    expect(canOpen(BONDS)).toBe(false);
    expect(canOpen({ ...WORLD, stock: 0.8 })).toBe(false);
    expect(canOpen({ ...WORLD, stock: null })).toBe(false);
    const inner = { symbol: "VWCE.DE", name: "Vanguard FTSE All-World UCITS ETF", weight: 0.3 };
    expect(canOpen({ ...WORLD, top: [inner] })).toBe(false);
  });
});
