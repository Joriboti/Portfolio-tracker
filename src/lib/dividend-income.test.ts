import { describe, expect, it } from "vitest";
import { dividendIncome, totalIncome } from "./dividend-income";
import { computeAutoDividends, type Transaction } from "./excel-parser";
import { computeSinceInception, computeYearlyBreakdown } from "./performance";

const row = (over: Partial<Transaction>): Transaction => ({
  ticker: "SAN", shares: 0, buyPrice: null, buyValue: null, buyDate: null,
  sellShares: null, sellPrice: null, sellValue: null, sellDate: null,
  result: null, portfolio: "p", ...over,
});
const buy = (ticker: string, shares: number, price: number) =>
  row({ ticker, shares, buyPrice: price, buyValue: shares * price, buyDate: "2023-01-10" });

const txns = [
  buy("SAN", 1000, 5),
  buy("ITX", 100, 25),
  row({ ticker: "ITX", sellShares: 100, sellPrice: 45, sellValue: 4500, sellDate: "2025-06-02", result: 2000 }),
  buy("KO", 10, 50),
];
const events = [
  { ticker: "SAN", exDate: "2024-04-29", amount: 0.1, currency: "EUR" },
  { ticker: "ITX", exDate: "2024-04-29", amount: 0.77, currency: "EUR" },
  { ticker: "KO", exDate: "2025-03-14", amount: 0.5, currency: "USD" },
];
const auto = computeAutoDividends(txns, events);
const base = { auto, recorded: [], txns, currency: "EUR", fxRates: { EUR: 1.25 } };

describe("computeAutoDividends around a sale", () => {
  const sell = (shares: number, sellDate: string | null) =>
    row({ sellShares: shares, sellPrice: 6, sellValue: shares * 6, sellDate, result: 0 });
  const ex = ["2023-01-10", "2023-06-01", "2024-06-01", "2025-06-01"].map((exDate) => ({
    ticker: "SAN", exDate, amount: 1, currency: "EUR",
  }));
  const held = (...sales: Transaction[]) =>
    computeAutoDividends([buy("SAN", 100, 5), ...sales], ex).map((d) => [d.exDate, d.sharesHeld]);

  it("counts nothing after everything is sold, nor on the day it was bought", () => {
    expect(held(sell(100, "2024-01-15"))).toEqual([["2023-06-01", 100]]);
  });

  it("counts only the shares left after a partial sale", () => {
    expect(held(sell(60, "2024-01-15"), sell(40, "2024-12-01"))).toEqual([
      ["2023-06-01", 100],
      ["2024-06-01", 40],
    ]);
  });

  it("still pays when sold on the ex-date, not when sold the day before", () => {
    expect(held(sell(100, "2024-06-01")).at(-1)).toEqual(["2024-06-01", 100]);
    expect(held(sell(100, "2024-05-31")).at(-1)).toEqual(["2023-06-01", 100]);
  });

  it("does not count shares sold on an unknown date", () => {
    expect(held(sell(100, null))).toEqual([]);
  });
});

describe("dividendIncome", () => {
  it("counts sold holdings and gives the performance figures the same total", () => {
    const { rows } = dividendIncome(base);
    // 1000 × 0.10 + 100 × 0.77 + 10 × 0.50 $ / 1.25
    expect(totalIncome(rows)).toBeCloseTo(181, 8);
    const since = computeSinceInception({
      txns, dividends: rows, interests: [], currentValue: 0, openCost: 0, realized: 0,
    });
    expect(since.dividends).toBeCloseTo(181, 8);
    const years = computeYearlyBreakdown(txns, rows, []);
    expect(years.reduce((s, y) => s + y.dividends, 0)).toBeCloseTo(181, 8);
  });

  it("uses the Excel only for holdings with no automatic dividends", () => {
    const { rows, unmatched } = dividendIncome({
      ...base,
      txns: [...txns, buy("FONS X", 1, 100)],
      recorded: [
        { ticker: "san", amount: 81, date: "2024-05-02" },
        { ticker: "Fons X", amount: 7, date: "2024-05-02" },
        { ticker: "Banc desconegut", amount: 9, date: "2024-05-02" },
      ],
    });
    expect(totalIncome(rows)).toBeCloseTo(188, 8);
    expect(unmatched).toEqual(["BANC DESCONEGUT"]);
  });

  it("keeps every Excel dividend when nothing is automatic", () => {
    const { rows, unmatched } = dividendIncome({
      ...base, auto: [], currency: "USD",
      recorded: [{ ticker: "Whatever", amount: 8, date: null }],
    });
    expect(totalIncome(rows)).toBeCloseTo(10, 8);
    expect(unmatched).toEqual([]);
  });

  it("leaves out and names what it cannot convert, instead of adding dollars as euros", () => {
    const { rows, noRate } = dividendIncome({ ...base, fxRates: {} });
    expect(totalIncome(rows)).toBeCloseTo(177, 8);
    expect(noRate).toEqual(["KO"]);
  });
});
