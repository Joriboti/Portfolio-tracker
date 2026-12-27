import { describe, expect, it } from "vitest";
import { ETF_EXAMPLES, ETF_HIGH_FEE, ETF_INVESTED, XRAY_EXAMPLES } from "./tool-examples";
import { projectMonteCarlo } from "./forecast";
import { concentrationOf, scoreDiversification } from "./xray-core";
import { matchFifo } from "./fifo-calc";

describe("figures quoted in the tool guides", () => {
  it.each([...ETF_EXAMPLES, ETF_HIGH_FEE])("ETF simulator at $ret% / $vol% / $ter%", (e) => {
    const r = projectMonteCarlo({
      startValue: 10_000,
      years: 20,
      assets: [
        { id: "portfolio", weight: 1, expectedReturn: e.ret / 100, volatility: e.vol / 100, ter: e.ter / 100 },
      ],
      correlation: [[1]],
      contribution: { amount: 200, frequency: "monthly" },
      rebalance: "none",
      taxDrag: 0,
      runs: 1500,
      seed: 12345,
    });
    expect(r.invested[20]).toBe(ETF_INVESTED);
    for (const k of ["p10", "p50", "p90"] as const) {
      expect(Math.abs(r.terminal[k] - e[k])).toBeLessThanOrEqual(50);
    }
  });

  it.each([...XRAY_EXAMPLES])("X-ray: $name", (e) => {
    const { effectiveN } = concentrationOf([...e.weights]);
    const slices = (w: readonly number[]) => w.map((weight, i) => ({ key: String(i), weight }));
    const r = scoreDiversification({
      effectiveN,
      count: e.weights.length,
      regions: slices(e.regions),
      sectors: slices(e.sectors),
    });
    expect(effectiveN).toBeCloseTo(e.effectiveN, 1);
    expect(r.score).toBe(e.score);
    expect(r.grade).toBe(e.grade);
  });
});

describe("matchFifo", () => {
  const buy = (shares: string, price: string, fee = "") => ({ type: "buy" as const, shares, price, fee });
  const sell = (shares: string, price: string, fee = "") => ({ type: "sell" as const, shares, price, fee });

  it("matches the worked example", () => {
    const r = matchFifo([buy("10", "100"), buy("10", "150"), sell("15", "200")]);
    expect(r.totalRealized).toBe(1250);
    expect(r.remainingShares).toBe(5);
    expect(r.remainingCost).toBe(150);
    expect(r.lots).toEqual([
      { bought: 10, left: 0, price: 100 },
      { bought: 10, left: 5, price: 150 },
    ]);
  });

  it("adds buy fees to the cost and takes sale fees off the proceeds", () => {
    const r = matchFifo([buy("10", "100", "5"), buy("10", "150", "5"), sell("15", "200", "5")]);
    // 1,250 less the first lot's 5, half of the second lot's 5, and the sale's 5.
    expect(r.totalRealized).toBeCloseTo(1237.5, 8);
    expect(r.remainingCost).toBeCloseTo(150.5, 8);
  });

  it("flags an oversell and skips incomplete rows", () => {
    const r = matchFifo([buy("5", "10"), buy("", "12"), sell("8", "11")]);
    expect(r.rows.map((x) => x.oversold)).toEqual([false, false, true]);
    expect(r.remainingShares).toBe(0);
  });
});
