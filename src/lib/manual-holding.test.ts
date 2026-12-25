import { describe, expect, it } from "vitest";
import { aggregatePositions, parseWorkbook, type Transaction } from "./excel-parser";
import { manualTransaction } from "./manual-holding";
import { buildPositionRow } from "./money";
import { hasForeignCurrency, transactionsIn } from "./txn-currency";

const typed = (price: number, currency: string) =>
  manualTransaction({ ticker: "ko", shares: 10, price, currency, buyDate: "2024-01-15" });

const imported = (text: string) =>
  parseWorkbook(new TextEncoder().encode(text).buffer as ArrayBuffer).transactions;

function row(txns: Transaction[], displayCurrency: string, fxRates: Record<string, number>) {
  const [pos] = aggregatePositions(transactionsIn(txns, "EUR", fxRates));
  return buildPositionRow({ ...pos, quote: { price: 70, currency: "USD" }, displayCurrency, fxRates });
}

describe("a holding typed into the form", () => {
  it("keeps the dollars that were paid", () => {
    expect(typed(60, "USD")).toMatchObject({
      ticker: "KO", shares: 10, buyPrice: 60, buyValue: 600, buyDate: "2024-01-15", currency: "USD",
    });
  });

  it("is still a plain euro row in euros", () => {
    const t = typed(50, "EUR");
    expect(hasForeignCurrency([t])).toBe(false);
    expect(transactionsIn([t], "EUR", {})[0]).toBe(t);
  });

  it("has no date when none is given", () => {
    const t = manualTransaction({ ticker: "KO", shares: 1, price: 1, currency: "EUR", buyDate: "" });
    expect(t.buyDate).toBeNull();
  });

  it("gives the same figures as the same purchase imported from a file", () => {
    const file = imported("Symbol,Shares,Average Cost,Currency\nKO,10,60,USD\n");
    for (const fx of [{ EUR: 1.05 }, { EUR: 1.25 }]) {
      for (const display of ["USD", "EUR"]) {
        expect(row([typed(60, "USD")], display, fx)).toEqual(row(file, display, fx));
      }
      const usd = row([typed(60, "USD")], "USD", fx);
      expect(usd.cost).toBeCloseTo(600, 6);
      expect(usd.pl).toBeCloseTo(100, 6);
    }
    expect(row([typed(60, "USD")], "EUR", { EUR: 1.25 }).cost).toBeCloseTo(480, 6);
  });

  it("adds up with a purchase of the same company in euros", () => {
    const both = [typed(60, "USD"), typed(50, "EUR")];
    expect(row(both, "EUR", { EUR: 1.2 }).cost).toBeCloseTo(1000, 6);
  });
});
