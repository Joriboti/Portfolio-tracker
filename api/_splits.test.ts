import { describe, expect, it } from "vitest";
import { extractStatements, isStaleEps, recentRows } from "./_edgar-core";
import { fetchSplits, HOME_SPLITS, splitFactorSince, splitRatio } from "./_splits";

describe("splitRatio", () => {
  it("accepts splits both ways and refuses spin-offs", () => {
    expect(splitRatio(10, 1)).toBe(10);
    expect(splitRatio(3, 2)).toBe(1.5);
    expect(splitRatio(1, 8)).toBe(1 / 8);
    expect(splitRatio(1998, 1000)).toBe(2); // Alphabet, class C
    // AT&T, GE (three), Dell, Pfizer, SAN scrip
    for (const r of [1.324, 1.253, 1.281, 1.04, 1.973, 1.054, 1.0435]) {
      expect(splitRatio(r, 1)).toBeNull();
    }
    expect(splitRatio(1, 0)).toBeNull();
  });
});

describe("splitFactorSince", () => {
  it("multiplies only the splits still to come", () => {
    const nvda = [{ date: "2021-07-20", ratio: 4 }, { date: "2024-06-10", ratio: 10 }];
    expect(splitFactorSince(nvda, "2020-05-01")).toBe(40);
    expect(splitFactorSince(nvda, "2022-05-01")).toBe(10);
    expect(splitFactorSince(nvda, "2024-08-01")).toBe(1);
  });
});

describe("fetchSplits", () => {
  it("tells no splits apart from no answer", async () => {
    expect(await fetchSplits({ chart: async () => ({}) }, "X")).toEqual([]);
    const down = { chart: async () => Promise.reject(new Error("429")) };
    expect(await fetchSplits(down, "X")).toBeNull();
  });
});

// Netflix around its ten-for-one of 17 November 2025. The first quarter of
// 2024 was filed before it; the full year came back restated in the next 10-K.
describe("extractStatements with splits", () => {
  const fact = (start: string, end: string, val: number, filed: string, frame: string) => ({
    start, end, val, filed, frame,
  });
  const facts = {
    facts: {
      "us-gaap": {
        EarningsPerShareDiluted: {
          units: {
            "USD/shares": [
              fact("2024-01-01", "2024-03-31", 5.28, "2025-04-18", "CY2024Q1"),
              fact("2024-04-01", "2024-06-30", 4.88, "2025-07-18", "CY2024Q2"),
              fact("2024-07-01", "2024-09-30", 5.4, "2025-10-22", "CY2024Q3"),
              fact("2024-01-01", "2024-12-31", 1.983, "2026-01-23", "CY2024"),
            ],
          },
        },
      },
    },
  };
  const q4 = (splits: Parameters<typeof extractStatements>[1]) =>
    extractStatements(facts, splits).find(
      (r) => r.periodType === "q" && r.periodEnd === "2024-12-31",
    )?.metrics.eps;

  it("derives the fourth quarter on one share count", () => {
    expect(q4([])).toBeCloseTo(-13.577, 3); // what the site showed
    expect(q4([{ date: "2025-11-17", ratio: 10 }])).toBeCloseTo(0.427, 3);
  });
});

describe("isStaleEps", () => {
  const base = {
    periodEnd: "2024-06-30",
    periodType: "q",
    stored: 4.88 as number | null,
    filed: 0.488 as number | null,
    hasSplits: true,
    adrRatio: 1,
    now: Date.parse("2026-12-25"),
  };
  it("replaces an old figure on another share count, or with the wrong sign", () => {
    expect(isStaleEps(base)).toBe(true);
    expect(isStaleEps({ ...base, stored: -13.58, filed: 0.43 })).toBe(true);
  });
  it("leaves everything else alone", () => {
    expect(isStaleEps({ ...base, stored: 0.49 })).toBe(false);
    expect(isStaleEps({ ...base, stored: null })).toBe(false);
    expect(isStaleEps({ ...base, hasSplits: false })).toBe(false);
    expect(isStaleEps({ ...base, periodEnd: "2026-03-31" })).toBe(false);
    expect(isStaleEps({ ...base, adrRatio: 8, periodEnd: "2016-03-31" })).toBe(false);
  });
});

describe("Toyota, whose ordinary share split without its ADR", () => {
  const now = Date.parse("2026-12-25");
  // 838.7bn yen over the 1.4bn ADRs of the day is about 600 yen each.
  it("puts an old filing on today's ADR", () => {
    const filed = (296.25 / splitFactorSince(HOME_SPLITS.TM, "2021-02-10")) * 10;
    expect(filed).toBeCloseTo(592.5);
    const o = { periodEnd: "2020-12-31", periodType: "q", hasSplits: true, adrRatio: 10, now };
    expect(isStaleEps({ ...o, stored: 2962.5, filed, homeSplitsKnown: true })).toBe(true);
  });
  it("reaches past six years only when the split date is known", () => {
    const o = { periodEnd: "2016-03-31", periodType: "a", stored: 735.36, filed: 1470.72, hasSplits: true, adrRatio: 10, now };
    expect(isStaleEps(o)).toBe(false);
    expect(isStaleEps({ ...o, homeSplitsKnown: true })).toBe(true);
  });
});

describe("recentRows", () => {
  it("keeps the years Yahoo itself serves", () => {
    const rows = [{ periodEnd: "2019-03-31" }, { periodEnd: "2024-03-31" }];
    expect(recentRows(rows, Date.parse("2026-12-25"))).toEqual([rows[1]]);
  });
});
