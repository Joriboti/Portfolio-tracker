// Made-up trades behind the sample report. The companies are real, the
// purchases, sales, dividends, tax and fees are not.

import type { Transaction } from "../excel-parser";
import type { ReportData } from "./annual-report";

export const SAMPLE_YEAR = 2025;

const row = (over: Partial<Transaction> & { ticker: string }): Transaction => ({
  shares: 0, buyPrice: null, buyValue: null, buyDate: null, sellShares: null,
  sellPrice: null, sellValue: null, sellDate: null, result: null, portfolio: "sample",
  ...over,
});
const buy = (ticker: string, buyDate: string, shares: number, buyPrice: number, buyFees: number) =>
  row({ ticker, buyDate, shares, buyPrice, buyFees, buyValue: shares * buyPrice + buyFees });
const sell = (ticker: string, sellDate: string, sellShares: number, sellPrice: number, sellFees: number) =>
  row({ ticker, sellDate, sellShares, sellPrice, sellFees, sellValue: sellShares * sellPrice - sellFees });

const TRADES = [
  buy("KO", "2022-09-12", 40, 60, 2),
  buy("AAPL", "2023-03-14", 20, 150, 1),
  buy("NKE", "2024-01-16", 15, 102, 1),
  buy("AAPL", "2024-02-06", 10, 185, 1),
  buy("MSFT", "2025-02-11", 4, 410, 1),
  sell("NKE", "2025-04-08", 15, 55, 1),
  sell("AAPL", "2025-05-20", 25, 205, 1),
  sell("KO", "2025-09-10", 15, 68, 1),
];

/** Ticker, date, gross, tax withheld (15%). */
const PAYMENTS: [string, string, number, number][] = [
  ["AAPL", "2025-02-13", 7.5, 1.13],
  ["KO", "2025-04-01", 20.4, 3.06],
  ["AAPL", "2025-05-15", 7.8, 1.17],
  ["MSFT", "2025-06-12", 3.32, 0.5],
  ["KO", "2025-07-01", 20.4, 3.06],
  ["AAPL", "2025-08-14", 1.3, 0.2],
  ["KO", "2025-10-01", 12.75, 1.91],
  ["KO", "2025-12-15", 12.75, 1.91],
];

export const SAMPLE_DATA: ReportData = {
  transactions: TRADES,
  dividends: PAYMENTS.map(([ticker, date, gross, withholding]) => ({
    ticker, date, gross, withholding, amount: Math.round((gross - withholding) * 100) / 100,
  })),
  interests: [{ date: "2025-12-31", amount: 18.4 }],
};
