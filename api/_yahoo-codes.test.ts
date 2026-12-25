import { describe, expect, it } from "vitest";
import { fillFromCodes, latestIsIncomplete, type StatementMetrics } from "./_statements-core";
import { parseCodedSeries } from "./_yahoo-codes";

// Microsoft, as the feed answered on 2026-12-25 (trimmed to two quarters).
const point = (asOfDate: string, raw: number) => ({
  asOfDate,
  periodType: "3M",
  currencyCode: "USD",
  restatedValue: { raw },
});
const FEED = {
  timeseries: {
    result: [
      {
        meta: { type: ["EQ4P8_3M"] },
        EQ4P8_3M: [point("2026-06-30", 4.81), null, point("2026-09-30", 4.92)],
      },
      {
        meta: { type: ["EQ2CG_3M"] },
        EQ2CG_3M: [point("2026-06-30", 90007000000), point("2026-09-30", 92279000000)],
      },
      { meta: { type: ["quarterlyTotalRevenue"] } },
    ],
  },
};
const metrics = (patch: Partial<StatementMetrics>): StatementMetrics => ({
  revenue: null, ebitda: null, netIncome: null, eps: null, operatingIncome: null,
  grossProfit: null, rnd: null, sga: null, shares: null, totalDebt: null, cash: null,
  fcf: null, ocf: null, capex: null, sbc: null, dividendsPaid: null, buybacks: null,
  ...patch,
});

describe("parseCodedSeries", () => {
  it("reads revenue and EPS per period", () => {
    const m = parseCodedSeries(FEED);
    expect(m.get("2026-09-30")).toEqual({ revenue: 92279000000, eps: 4.92 });
    expect(m.size).toBe(2);
  });
  it("gives nothing for an error payload", () => {
    expect(parseCodedSeries(null).size).toBe(0);
    expect(parseCodedSeries({ timeseries: { result: null, error: {} } }).size).toBe(0);
  });
});

describe("fillFromCodes", () => {
  const coded = parseCodedSeries(FEED);
  it("fills only what is missing", () => {
    const rows = new Map([["2026-09-30", metrics({ netIncome: 36629000000, eps: 5 })]]);
    const r = fillFromCodes(rows, coded).get("2026-09-30");
    expect(r).toMatchObject({ revenue: 92279000000, eps: 5, netIncome: 36629000000 });
  });
  it("adds a quarter the statements do not have yet", () => {
    const r = fillFromCodes(new Map(), coded);
    expect(r.get("2026-09-30")).toEqual(metrics({ revenue: 92279000000, eps: 4.92 }));
    expect(r.get("2026-06-30")?.revenue).toBe(90007000000);
  });
});

describe("latestIsIncomplete", () => {
  const row = (period_end: string, patch: Partial<StatementMetrics>) => ({
    period_end,
    period_type: "q",
    data: metrics(patch),
  });
  it("looks at the latest period with results, not at share-count rows", () => {
    const good = row("2026-09-30", { netIncome: 1, revenue: 2, eps: 3 });
    expect(latestIsIncomplete([good, row("2026-10-20", { shares: 9 })])).toBe(false);
    expect(latestIsIncomplete([row("2024-09-30", { netIncome: 1 }), good])).toBe(false);
    expect(latestIsIncomplete([row("2026-09-30", { netIncome: 1 })])).toBe(true);
    expect(latestIsIncomplete([])).toBe(false);
  });
});
