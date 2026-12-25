import { describe, expect, it } from "vitest";
import {
  freeCashflowApplies,
  sharesBehindPrice,
  trailingFreeCashflow,
  trailingSum,
  type DatedValue,
} from "./trailing";

const v = (periodEnd: string, value: number | null): DatedValue => ({ periodEnd, value });
const NOW = Date.parse("2026-12-25");

// Free cash flow as filed, in billions, with the share-count-only rows that
// sit between the quarters in the live payload.
const MSFT = [
  v("2025-12-31", 5.882),
  v("2026-01-22", null),
  v("2026-03-31", 15.803),
  v("2026-04-23", null),
  v("2026-06-30", 19.639),
  v("2026-07-23", null),
  v("2026-09-30", 18.633),
];
const GOOGL = [
  v("2025-09-30", 24.461),
  v("2025-12-31", 24.551),
  v("2026-03-31", 10.116),
  v("2026-06-30", -5.855),
  v("2026-09-30", -9.065),
];

describe("trailingSum", () => {
  it("steps over rows that carry no figure", () => {
    const r = trailingSum(MSFT);
    expect(r?.value).toBeCloseTo(59.957, 6);
    expect(r?.periodEnd).toBe("2026-09-30");
  });
  it("counts a quarter filed under two dates once", () => {
    // AMD: fiscal end 27 June, also on file as 30 June.
    const amd = [
      v("2025-12-31", 2.378),
      v("2026-03-31", 2.566),
      v("2026-06-27", 1.558),
      v("2026-06-30", 1.558),
      v("2026-09-30", 0.554),
    ];
    expect(trailingSum(amd)?.value).toBeCloseTo(7.056, 6);
  });
  it("refuses to bridge a missing quarter", () => {
    // Amazon: no cash flow on file for June 2026.
    const amzn = [
      v("2025-09-30", 1),
      v("2025-12-31", 14.937),
      v("2026-03-31", -18.171),
      v("2026-06-30", null),
      v("2026-09-30", -34.837),
    ];
    expect(trailingSum(amzn)).toBeNull();
  });
  it("accepts 12- and 17-week quarters and any row order", () => {
    const rows = [
      v("2026-05-10", 3),
      v("2025-08-31", 1), // 17-week quarter end
      v("2025-11-23", 1),
      v("2026-02-15", 2),
      v("2026-08-30", 4),
    ];
    expect(trailingSum(rows)?.value).toBe(10);
  });
});

describe("trailingFreeCashflow", () => {
  it("gives Microsoft and Alphabet the per-share figure their accounts support", () => {
    // Yahoo's own field said 0.40 and −0.20 on the same day.
    const msft = trailingFreeCashflow(MSFT, [], NOW)!.value * 1e9;
    expect(msft / sharesBehindPrice(3465285206016, 466.63, 7426194552)!).toBeCloseTo(8.07, 2);
    const googl = trailingFreeCashflow(GOOGL, [], NOW)!.value * 1e9;
    expect(googl / sharesBehindPrice(3601035427840, 292.91, 5888000000)!).toBeCloseTo(1.61, 2);
  });
  it("falls back to the last full year when quarters are incomplete", () => {
    const annual = [v("2024-12-31", 13.373), v("2025-12-31", 14.205)];
    const halfYears = [v("2025-06-30", 4), v("2025-12-31", 10)];
    expect(trailingFreeCashflow(halfYears, annual, NOW)).toEqual({
      value: 14.205,
      periodEnd: "2025-12-31",
    });
  });
  it("does not pass old figures off as current", () => {
    const old = MSFT.map((r) => ({ ...r, periodEnd: r.periodEnd.replace(/^2026/, "2024").replace(/^2025/, "2023") }));
    expect(trailingFreeCashflow(old, [v("2024-06-30", 74)], NOW)).toBeNull();
  });
});

describe("sharesBehindPrice", () => {
  it("counts every share class, not only the quoted one", () => {
    expect(sharesBehindPrice(3601035427840, 292.91, 5888000000)! / 1e9).toBeCloseTo(12.29, 2);
  });
  it("uses the reported count when market cap or price is missing", () => {
    expect(sharesBehindPrice(null, 10, 5)).toBe(5);
    expect(sharesBehindPrice(100, 0, 5)).toBe(5);
  });
});

describe("freeCashflowApplies", () => {
  it("leaves banks out", () => {
    expect(freeCashflowApplies("Banks - Diversified")).toBe(false);
    expect(freeCashflowApplies("Software - Infrastructure")).toBe(true);
    expect(freeCashflowApplies(null)).toBe(true);
  });
});
