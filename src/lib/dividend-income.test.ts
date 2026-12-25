import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { dividendIncome, totalIncome } from "./dividend-income";
import { computeAutoDividends, parseWorkbook, type Transaction } from "./excel-parser";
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
const base = {
  auto, recorded: [], hasRecorded: false, currency: "EUR", fxRates: { EUR: 1.25 },
};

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
  const recorded = [
    { ticker: "san", amount: 81, date: "2024-05-02" },
    { ticker: "Fons X", amount: 7, date: "2025-05-02" },
  ];

  it("counts only the Excel's dividends when it has any, in every total", () => {
    const { source, rows, counted } = dividendIncome({ ...base, recorded, hasRecorded: true });
    expect(source).toBe("recorded");
    expect(rows.map((r) => r.ticker)).toEqual(["SAN", "FONS X"]);
    expect(totalIncome(rows)).toBeCloseTo(88, 8);
    const since = computeSinceInception({
      txns, dividends: counted, interests: [], currentValue: 0, openCost: 0, realized: 0,
    });
    expect(since.dividends).toBeCloseTo(88, 8);
    const years = computeYearlyBreakdown(txns, counted, []);
    expect(years.reduce((sum, y) => sum + y.dividends, 0)).toBeCloseTo(88, 8);
  });

  it("without any, shows an estimate that stays out of the gain", () => {
    const { source, rows, counted } = dividendIncome(base);
    expect(source).toBe("estimate");
    // 1000 × 0.10 + 100 × 0.77 + 10 × 0.50 $ / 1.25
    expect(totalIncome(rows)).toBeCloseTo(181, 8);
    expect(counted).toEqual([]);
  });

  it("does not fall back to the estimate when the recorded holdings are hidden", () => {
    expect(dividendIncome({ ...base, hasRecorded: true }).rows).toEqual([]);
  });

  it("converts the Excel's euros to the display currency", () => {
    const { rows } = dividendIncome({ ...base, recorded, hasRecorded: true, currency: "USD" });
    expect(totalIncome(rows)).toBeCloseTo(110, 8);
  });

  it("leaves out and names what it cannot convert, instead of adding dollars as euros", () => {
    const { rows, noRate } = dividendIncome({ ...base, fxRates: {} });
    expect(totalIncome(rows)).toBeCloseTo(177, 8);
    expect(noRate).toEqual(["KO"]);
  });
});

describe("reading the dividends sheet", () => {
  const HEAD = ["Nom", "Nº titols", "Preu compra", "Valor compra", "Data compra",
    "Nº titols", "Preu venda", "Valor venda", "Data venda", "Resultat"];
  const read = (rows: unknown[][], ref?: string) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb, XLSX.utils.aoa_to_sheet([["Cartera"], [], HEAD, ["SAN", 100, 5, 500, 45301]]), "Portfolio 1 (TR)",
    );
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    if (ref) sheet["!ref"] = ref;
    XLSX.utils.book_append_sheet(wb, sheet, "Interessos i dividends");
    return parseWorkbook(XLSX.write(wb, { type: "array", bookType: "xlsx" })).dividends;
  };
  const e = (...cells: unknown[]) => [null, null, null, null, ...cells];

  it("reads the Catalan template, without its headers or its total", () => {
    expect(read([
      ["Interessos", null, null, null, "Dividends"],
      ["Data", "Import", null, null, "Acció", "Import", "Data"],
      [45400, 3, null, null, "SAN", 12.5, 45411],
      e("Acciona", "4,20 €", "15/01/2025"),
      e("Total", 16.7),
    ])).toEqual([
      { ticker: "SAN", amount: 12.5, date: "2024-04-29" },
      { ticker: "Acciona", amount: 4.2, date: "2025-01-15" },
    ]);
  });

  it("reads them when the interest columns are empty and the sheet starts at E", () => {
    expect(read([e("Acció", "Import", "Data"), e("SAN", 12.5, 45411)], "E1:G2")).toHaveLength(1);
  });
});
