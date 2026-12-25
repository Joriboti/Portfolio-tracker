import { describe, expect, it } from "vitest";
import { aggregatePositions, computeAutoDividends, normalizeTicker, type Transaction } from "./excel-parser";
import { adjustForSplits, isShareSplit, refsFromHistory, shareRatio, type SplitHistory, type StockSplit } from "./splits";

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const series = (currency: string, points: Record<string, number>) => ({
  currency,
  days: Object.keys(points).map(day),
  closes: Object.values(points),
});

// NVDA and GE closes are Yahoo's, already divided by the later splits.
const history: SplitHistory = {
  splits: {
    NVDA: [
      { date: "2021-07-20", numerator: 4, denominator: 1 },
      { date: "2024-06-10", numerator: 10, denominator: 1 },
    ],
    GE: [
      { date: "2021-08-02", numerator: 1, denominator: 8 },
      { date: "2023-01-04", numerator: 1281, denominator: 1000 },
      { date: "2024-04-02", numerator: 1253, denominator: 1000 },
    ],
    HALF: [{ date: "2024-01-10", numerator: 5, denominator: 4 }],
  },
  closes: {
    NVDA: series("USD", { "2020-01-10": 5.98, "2022-01-10": 27.4, "2023-01-10": 15.91, "2024-09-10": 108.1 }),
    GE: series("USD", { "2021-01-11": 54, "2024-09-10": 165 }),
    HALF: series("USD", { "2023-01-10": 40 }),
  },
  fx: { EUR: series("USD", { "2020-01-10": 1.11, "2022-01-10": 1.133, "2023-01-10": 1.0737, "2024-09-10": 1.102 }) },
};
const run = (rows: Transaction[], h = history) => adjustForSplits(rows, refsFromHistory(h), normalizeTicker);

const row = (over: Partial<Transaction>): Transaction => ({
  ticker: "NVDA", shares: 0, buyPrice: null, buyValue: null, buyDate: null,
  sellShares: null, sellPrice: null, sellValue: null, sellDate: null,
  result: null, portfolio: "p", currency: "USD", ...over,
});
const buy = (shares: number, price: number, date: string | null, over: Partial<Transaction> = {}) =>
  row({ shares, buyPrice: price, buyValue: shares * price, buyDate: date, ...over });
const sell = (shares: number, price: number, date: string | null, over: Partial<Transaction> = {}) =>
  row({ sellShares: shares, sellPrice: price, sellValue: shares * price, sellDate: date, ...over });
const held = (rows: Transaction[]) => aggregatePositions(rows).find((p) => p.isOpen)?.shares ?? 0;

describe("which events are share splits", () => {
  const s = (numerator: number, denominator: number): StockSplit => ({ date: "2024-01-01", numerator, denominator });
  it("takes splits and reverse splits, not spin-offs or scrip issues", () => {
    expect([s(10, 1), s(3, 2), s(5, 4), s(1, 8), s(1, 25)].every(isShareSplit)).toBe(true);
    expect([s(1281, 1000), s(1253, 1000), s(21, 20), s(103, 100), s(1, 1), s(1324, 1000), s(1973, 1000)].some(isShareSplit)).toBe(false);
    expect(shareRatio(s(1998, 1000))).toBe(2); // Alphabet, 2014
    expect(shareRatio(s(1, 8))).toBe(1 / 8);
  });
});

describe("purchases before a split", () => {
  it("turns 10 NVIDIA shares from 2023 into 100, for the same money", () => {
    const { rows, adjusted, unclear } = run([buy(10, 158, "2023-01-11")]);
    expect(rows[0]).toMatchObject({ shares: 100, buyValue: 1580 });
    expect(rows[0].buyPrice).toBeCloseTo(15.8);
    expect(adjusted).toEqual([{ ticker: "NVDA", splits: [history.splits.NVDA[1]] }]);
    expect(unclear).toEqual([]);
    const divs = computeAutoDividends(rows, [{ ticker: "NVDA", exDate: "2023-03-07", amount: 0.004, currency: "USD" }]);
    expect(divs[0].total).toBeCloseTo(0.4);
  });

  it("leaves a file already in today's shares alone, and a second pass changes nothing", () => {
    const original = [buy(100, 15.8, "2023-01-11")];
    expect(run(original).rows[0]).toBe(original[0]);
    expect(run(original).adjusted).toEqual([]);
    const once = run([buy(10, 158, "2023-01-11")]).rows;
    expect(run(once).rows).toEqual(once);
  });

  it("reads euros at the rate of the day", () => {
    expect(run([buy(10, 147, "2023-01-11", { currency: null })]).rows[0].shares).toBe(100);
    expect(run([buy(100, 14.7, "2023-01-11", { currency: null })]).rows[0].shares).toBe(100);
  });

  it("applies every later split, or only the ones the file misses", () => {
    expect(run([buy(1, 239, "2020-01-10")]).rows[0].shares).toBe(40);
    expect(run([buy(4, 59.8, "2020-01-10")]).rows[0].shares).toBe(40);
    expect(run([buy(40, 5.98, "2020-01-10")]).rows[0].shares).toBe(40);
  });

  it("handles a reverse split and ignores the spin-offs after it", () => {
    // $10.8 a share: 54 today, times 1281/1000 and 1253/1000, over 8.
    const { rows } = run([buy(800, 10.8, "2021-01-11", { ticker: "GE" })]);
    expect(rows[0].shares).toBe(100);
  });

  it("does not touch purchases after the split or with no date", () => {
    const rows = [buy(10, 108, "2024-09-10"), buy(5, 150, null)];
    const r = run(rows);
    expect(r.rows).toEqual(rows);
    expect(r.unclear).toEqual([]);
  });
});

describe("when the prices don't settle it", () => {
  it("leaves the ticker as written and says so", () => {
    for (const rows of [
      [buy(10, 60, "2023-01-11")], // between both readings
      [buy(10, 158, "2015-01-11")], // no price that far back
      [buy(10, 46, "2023-01-11", { ticker: "HALF" })], // 5:4 leaves little room to tell
      [buy(100, 158, "2023-01-11", { buyValue: 1580 })], // shares updated, price not
      [buy(10, 158, "2023-01-11"), buy(5, 150, null)], // the undated ones could be either
    ]) {
      const r = run(rows);
      expect(r.rows).toEqual(rows);
      expect(r.adjusted).toEqual([]);
      expect(r.unclear).toHaveLength(1);
    }
  });

  it("does the same without an exchange rate", () => {
    const r = run([buy(10, 147, "2023-01-11", { currency: null })], { ...history, fx: {} });
    expect(r.rows[0].shares).toBe(10);
    expect(r.unclear).toHaveLength(1);
  });

  it("one unclear row holds back the whole ticker, and no other", () => {
    const r = run([buy(10, 158, "2023-01-11"), buy(10, 60, "2023-01-11"), buy(8, 80, "2021-01-11", { ticker: "GE" })]);
    expect(r.rows[0].shares).toBe(10);
    expect(r.unclear.map((u) => u.ticker)).toEqual(["NVDA"]);
  });

  it("does not ask about holdings that are already sold", () => {
    const r = run([buy(10, 60, "2023-01-11"), sell(10, 62, "2023-01-12")]);
    expect(r.unclear).toEqual([]);
    expect(r.rows[0].shares).toBe(10);
  });
});

describe("sales around a split", () => {
  it("bought before, sold after", () => {
    expect(held(run([buy(10, 158, "2023-01-11"), sell(40, 108, "2024-09-10")]).rows)).toBeCloseTo(60);
  });

  it("bought and sold before", () => {
    expect(held(run([buy(10, 158, "2023-01-11"), sell(4, 160, "2023-01-12")]).rows)).toBeCloseTo(60);
  });

  it("never brings a sold holding back", () => {
    // Both sides in the old shares, in one row or two, with a readable price or not.
    for (const price of [1081, 400]) {
      expect(held(run([buy(10, 158, "2023-01-11"), sell(10, price, "2024-09-10")]).rows)).toBe(0);
      expect(held(run([buy(10, 158, "2023-01-11", { sellShares: 10, sellPrice: price, sellDate: "2024-09-10" })]).rows)).toBe(0);
    }
    const closed = [buy(10, 158, null, { sellShares: 10, sellPrice: 160, sellDate: "2023-07-01" })];
    expect(run(closed).rows).toEqual(closed);
  });

  it("reads a sale noted in the old shares after the split", () => {
    expect(held(run([buy(10, 158, "2023-01-11"), sell(5, 1081, "2024-09-10")]).rows)).toBeCloseTo(50);
  });
});
