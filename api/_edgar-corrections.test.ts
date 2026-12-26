import { describe, expect, it } from "vitest";
import { corrections, extractStatements } from "./_edgar-core";
import type { StatementMetrics } from "../src/lib/statements.js";

type Fact = { start: string; end: string; val: number; filed: string; frame?: string };
const ENDS = ["03-31", "06-30", "09-30"];
const STARTS = ["01-01", "04-01", "07-01"];

/** A year as a 10-K leaves it: three quarters and the total, no fourth. */
function year(y: number, quarters: number[], total: number): Fact[] {
  const filed = `${y + 1}-02-10`;
  return [
    ...quarters.map((val, i) => ({
      start: `${y}-${STARTS[i]}`, end: `${y}-${ENDS[i]}`, val, filed, frame: `CY${y}Q${i + 1}`,
    })),
    { start: `${y}-01-01`, end: `${y}-12-31`, val: total, filed, frame: `CY${y}` },
  ];
}
const filing = (concepts: Record<string, Record<string, Fact[]>>) => ({
  facts: {
    "us-gaap": Object.fromEntries(
      Object.entries(concepts).map(([c, units]) => [c, { units }]),
    ),
  },
});
const at = (facts: unknown, end: string, type: "q" | "a", opts = {}) =>
  extractStatements(facts as never, [], opts).find(
    (r) => r.periodEnd === end && r.periodType === type,
  )!.metrics;
const eps = (y: number, income: [number[], number], perShare: [number[], number]) =>
  at(
    filing({
      NetIncomeLoss: { USD: year(y, ...income) },
      EarningsPerShareDiluted: { "USD/shares": year(y, ...perShare) },
    }),
    `${y}-12-31`,
    "q",
  ).eps;

describe("fourth-quarter EPS when the share count moves", () => {
  it("uses share counts in an IPO year (Uber reported -0.64)", () => {
    expect(
      eps(2019, [[-1012e6, -5236e6, -1162e6], -8506e6], [[-2.26, -4.72, -0.68], -6.81]),
    ).toBeCloseTo(-0.63, 2);
  });
  it("gives nothing when the counts make no sense either (Lucid)", () => {
    expect(
      eps(2021, [[-748e6, -262e6, -524e6], -2580e6], [[-89.29, -7.21, -0.43], -6.41]),
    ).toBeNull();
  });
  it("keeps the plain subtraction in an ordinary year", () => {
    expect(eps(2024, [[10e9, 11e9, 12e9], 46e9], [[1, 1.1, 1.2], 4.6])).toBeCloseTo(1.3);
  });
});

describe("which filed revenue is the total", () => {
  const revenue = (c: Record<string, number>) =>
    at(
      filing(
        Object.fromEntries(
          Object.entries(c).map(([k, v]) => [k, { USD: year(2018, [], v) }]),
        ),
      ),
      "2018-12-31",
      "a",
    ).revenue;
  const CONTRACTS = "RevenueFromContractWithCustomerExcludingAssessedTax";
  it("is not one business tagged as Revenues (P&G)", () => {
    expect(revenue({ Revenues: 28.4e9, SalesRevenueNet: 82e9 })).toBe(82e9);
  });
  it("is after rebates (Mastercard)", () => {
    expect(revenue({ [CONTRACTS]: 21.8e9, Revenues: 15e9 })).toBe(15e9);
  });
  it("is not a sliver tagged as Revenues beside the contracts (Nio)", () => {
    expect(revenue({ [CONTRACTS]: 49.3e9, Revenues: 0.1e9 })).toBe(49.3e9);
  });
  it("is left alone when the two are close", () => {
    expect(revenue({ [CONTRACTS]: 100e9, Revenues: 104e9 })).toBe(100e9);
  });
});

describe("fourth quarter of a year that was restated", () => {
  const C = "RevenueFromContractWithCustomerExcludingAssessedTax";
  const q4 = (facts: Fact[]) => at(filing({ [C]: { USD: facts } }), "2019-12-31", "q").revenue;
  /** The quarters repeated a year on, and the year cut after a spin-off. */
  const restated = (first: number, later: number) => [
    ...year(2019, [18.2e9, 19.2e9, 18e9], first).map(({ frame, ...f }) => (frame === "CY2019" ? f : { ...f, frame })),
    { start: "2019-01-01", end: "2019-12-31", val: later, filed: "2022-02-22", frame: "CY2019" },
  ];
  it("takes the quarters from the year they belonged to (IBM)", () => {
    expect(q4(restated(77.1e9, 57.7e9))).toBeCloseTo(21.7e9, -6);
  });
  it("keeps the restated year when the first report was the slip (Lilly)", () => {
    expect(q4(restated(-77.1e9, 77.1e9))).toBeCloseTo(21.7e9, -6);
  });
  it("ignores a quarter tagged with the whole year (Oracle)", () => {
    const facts = year(2019, [9.2e9, 9.6e9, 9.8e9], 39.1e9);
    const wrong = { start: "2019-10-01", end: "2019-12-31", val: 39.1e9, filed: "2020-02-10", frame: "CY2019Q4" };
    expect(q4([...facts, wrong])).toBeCloseTo(10.5e9, -6);
    const other = filing({ [C]: { USD: facts }, Revenues: { USD: [wrong] } });
    expect(at(other, "2019-12-31", "q").revenue).toBeCloseTo(10.5e9, -6);
  });
});

describe("corrections", () => {
  const m = (o: Partial<StatementMetrics>) => o as StatementMetrics;
  it("puts a dollar column back in the reporting currency (Alibaba)", () => {
    const own = m({ revenue: 717.3e9, sharesOut: 21.7e9 } as Partial<StatementMetrics>);
    const usd = m({ revenue: 109.5e9, sharesOut: 21.7e9 } as Partial<StatementMetrics>);
    expect(corrections(usd, own, [usd])).toEqual({ revenue: 717.3e9 });
  });
  it("never touches a figure it did not write", () => {
    expect(corrections(m({ revenue: 700 }), m({ revenue: 900 }), [m({ revenue: 100 })])).toEqual({});
    expect(corrections(m({ revenue: 100 }), m({ revenue: null }), [m({ revenue: 100 })])).toEqual({});
  });
  it("withdraws a profit per share on a loss", () => {
    const filed = m({ eps: null, netIncome: -1e9 });
    expect(corrections(m({ eps: 21.5 }), filed, [m({ eps: 2.15 })])).toEqual({ eps: null });
    expect(corrections(m({ eps: -0.6 }), filed, [m({ eps: 2.15 })])).toEqual({});
  });
  it("accepts a sign the filing itself states (preferred dividends)", () => {
    const filed = m({ eps: -0.08, netIncome: 1e8 });
    expect(corrections(m({ eps: -0.08 }), filed, [filed])).toEqual({});
  });
});
