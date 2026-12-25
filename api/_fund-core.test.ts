import { describe, expect, it } from "vitest";
import { parseFund } from "./_fund-core";

describe("parseFund", () => {
  it("reads holdings and sectors of an ETF", () => {
    const f = parseFund({
      quoteType: { quoteType: "ETF", longName: "World ETF" },
      topHoldings: {
        stockPosition: { raw: 0.99 },
        holdings: [
          { symbol: "MSFT", holdingName: "Microsoft Corp", holdingPercent: 0.04 },
          { symbol: "AAPL", holdingName: "Apple Inc", holdingPercent: { raw: 0.06 } },
          { symbol: "X", holdingName: "Empty", holdingPercent: 0 },
        ],
        sectorWeightings: [{ realestate: 0.1 }, { technology: 0.3 }, { energy: 0 }],
      },
    });
    expect(f?.stock).toBe(0.99);
    expect(f?.top.map((h) => h.symbol)).toEqual(["AAPL", "MSFT"]);
    expect(f?.sectors.map((s) => s.key)).toEqual(["Technology", "Real Estate"]);
    expect(f?.sectors[0].weight).toBeCloseTo(0.75, 10);
  });

  it("is null for a company and a closed fund for a gold ETC", () => {
    expect(parseFund({ quoteType: { quoteType: "EQUITY", longName: "Apple Inc." } })).toBeNull();
    expect(parseFund({})).toBeNull();
    expect(
      parseFund({ quoteType: { quoteType: "EQUITY", longName: "iShares Physical Gold ETC" } }),
    ).toEqual({ name: "iShares Physical Gold ETC", stock: null, top: [], sectors: [] });
  });
});
