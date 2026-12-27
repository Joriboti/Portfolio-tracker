import { describe, expect, it } from "vitest";
import { readPortfolio } from "./portfolio-reading";
import { portfolioRisk } from "./risk";
import { ratingSignal, ratingVerdict, trendSignal, trendVerdict, type HoldingSignals } from "./signals";
import type { StatementRow } from "./statements";

const day = (i: number) => new Date(Date.UTC(2021, 0, 4) + i * 86_400_000).toISOString().slice(0, 10);
const annual = (year: number, eps: number) =>
  ({ periodEnd: `${year}-12-31`, metrics: { eps } }) as unknown as StatementRow;

describe("trendSignal", () => {
  it("averages the last 200 sessions, today included", () => {
    const closes = Array.from({ length: 250 }, (_, i) => ({ date: day(i), close: i < 50 ? 9999 : 100 }));
    closes[249].close = 80;
    const s = trendSignal(closes)!;
    expect(s.average).toBeCloseTo((199 * 100 + 80) / 200, 10);
    expect(trendVerdict(s)).toBe("below");
  });
  it("says nothing with fewer sessions, and nothing below 1%", () => {
    expect(trendSignal(Array.from({ length: 199 }, (_, i) => ({ date: day(i), close: 1 })))).toBeNull();
    expect(trendVerdict({ price: 99.5, average: 100, asOf: "" })).toBe("near");
  });
});

describe("ratingSignal", () => {
  const prices = Array.from({ length: 200 }, (_, i) => ({ date: day(i * 7), close: i === 199 ? 100 : 200 }));
  const data = {
    prices,
    quarters: [],
    annual: [annual(2019, 10), annual(2020, 10), annual(2021, 10), annual(2022, 10), annual(2023, 10)],
    panel: null,
    fx: [],
  };
  it("compares today's P/E with the average of the weeks before", () => {
    const s = ratingSignal(data, 10)!;
    expect(s.now).toBe(10);
    expect(s.average).toBeCloseTo((199 * 20 + 10) / 200, 10);
    expect(ratingVerdict(s)).toBe("below");
  });
  it("stays quiet when the provider's P/E is missing or far off", () => {
    expect(ratingSignal(data, null)).toBeNull();
    expect(ratingSignal(data, 25)).toBeNull();
  });
  it("stays quiet with under three years of profits", () => {
    expect(ratingSignal({ ...data, prices: prices.slice(-150) }, 10)).toBeNull();
  });
  it("does not flag a company that is only under an average inflated by spikes", () => {
    expect(ratingVerdict({ now: 36, average: 42, median: 18, years: 3 })).toBe("skewed");
  });
});

describe("readPortfolio", () => {
  const signal = (o: Partial<HoldingSignals>): HoldingSignals => ({
    ticker: "X", symbol: "X", currency: "USD", sector: "Technology", fund: null, trend: null, rating: null, ...o,
  });
  it("counts and weighs what is below, over what could be measured", () => {
    const r = readPortfolio(
      [
        { ticker: "A", value: 300, cost: 200 },
        { ticker: "B", value: 100, cost: 150 },
        { ticker: "C", value: null, cost: 100 },
      ],
      {
        A: signal({ symbol: "A", trend: { price: 90, average: 100, asOf: "" } }),
        B: signal({ symbol: "B", trend: { price: 110, average: 100, asOf: "" } }),
        C: null,
      },
    );
    expect(r.trend).toEqual({ below: 1, measured: 2, weight: 0.6 });
    expect(r.rating.measured).toBe(0);
    // C has no price: neither a gain nor a loss.
    expect(r.gains).toEqual([{ ticker: "A", pl: 100, points: 100 / 350 }]);
    expect(r.losses.map((m) => m.ticker)).toEqual(["B"]);
  });
});

describe("portfolioRisk", () => {
  const dates = ["d0", "d1", "d2", "d3", "d4"];
  it("splits the variance so that it adds up to one", () => {
    const r = portfolioRisk(dates, { A: [0.1, -0.1, 0.1, -0.1], B: [0, 0, 0, 0] }, { A: 0.5, B: 0.5 });
    expect(r.shares.map((s) => [s.ticker, s.weight])).toEqual([["A", 0.5], ["B", 0.5]]);
    expect(r.shares[0].share).toBeCloseTo(1, 10);
    expect(r.shares[1].share).toBeCloseTo(0, 10);
  });
  it("dates the worst fall and its recovery", () => {
    const r = portfolioRisk(dates, { A: [0.1, -0.5, 0.5, 1] }, { A: 1 });
    expect(r.drawdown).toEqual({ depth: 0.5, from: "d1", to: "d2", recovered: "d4" });
    expect(portfolioRisk(dates, { A: [0.1, -0.5, 0.5, 0.1] }, { A: 1 }).drawdown?.recovered).toBeNull();
  });
});
