import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  aggregatePositions,
  computeRealizedPLByYear,
  parseWorkbook,
  withCurrency,
  type ParsedWorkbook,
} from "./excel-parser";
import { parseAmount, parseDate } from "./broker-import";
import { buildPositionRow } from "./money";
import { SPREADSHEET_ACCEPT } from "./sheet-link";
import { hasForeignCurrency, transactionsIn } from "./txn-currency";

const csv = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
function xlsx(sheets: Record<string, unknown[][]>, tweak?: (wb: XLSX.WorkBook) => void): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  tweak?.(wb);
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}
const codes = (p: ParsedWorkbook) => p.notices.map((n) => n.code);

// USD per EUR. The dollar figures must not depend on it.
const RATES = [{ EUR: 1.05 }, { EUR: 1.25 }];
/** What the dashboard shows for a ticker, in dollars. */
function inDollars(p: ParsedWorkbook, ticker: string, price: number, fxRates: Record<string, number>) {
  const pos = aggregatePositions(transactionsIn(p.transactions, "EUR", fxRates)).find((x) => x.ticker === ticker)!;
  const row = buildPositionRow({
    ...pos,
    quote: { price, currency: "USD" },
    displayCurrency: "USD",
    fxRates,
  });
  const realized = aggregatePositions(transactionsIn(p.transactions, "USD", fxRates)).find(
    (x) => x.ticker === ticker,
  )!.realizedPL;
  return { shares: row.shares, cost: row.cost, pl: row.pl, realized };
}

// Made-up accounts, laid out like the exports of US brokers.
const TRADES = `"Transactions for account XXXX-123 as of 07/01/2024"
"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"
"06/28/2024","Cash Dividend","AAPL","APPLE INC","","","","$2.40"
"06/20/2024 as of 06/18/2024","Sell","AAPL","APPLE INC","4","$210.00","$1.00","$839.00"
"03/15/2024","Reinvest Shares","AAPL","APPLE INC","0.5","$172.00","","-$86.00"
"03/15/2024","Reinvest Dividend","AAPL","APPLE INC","","","","$86.00"
"02/01/2024","Buy to Open","AAPL 01/17/2025 200.00 C","CALL APPLE INC $200","1","$9.00","$0.65","-$900.65"
"01/16/2024","Buy","BRK.B","BERKSHIRE HATHAWAY","3","$360.00","","-$1,080.00"
"01/15/2024","Buy","AAPL","APPLE INC","10","$180.00","$2.00","-$1,802.00"
"Transactions Total","","","","","","","$1.00"
`;

describe("trades with English columns (CSV)", () => {
  const p = parseWorkbook(csv(TRADES), { fallbackCurrency: "EUR" });

  it("reads buys, sells and reinvested shares, oldest first", () => {
    expect(p.transactions.map((t) => [t.ticker, t.shares, t.sellShares, t.buyDate ?? t.sellDate])).toEqual([
      ["AAPL", 10, null, "2024-01-15"],
      ["BRK-B", 3, null, "2024-01-16"],
      ["AAPL", 0.5, null, "2024-03-15"],
      ["AAPL", 0, 4, "2024-06-20"],
    ]);
    expect(p.currency).toEqual({ code: "USD", source: "file" });
  });

  it("says what it left out", () => {
    expect(p.notices.find((n) => n.code === "unsupportedTrades")?.count).toBe(1);
    expect(p.notices.find((n) => n.code === "skippedRows")?.count).toBe(2);
    expect(codes(p)).not.toContain("unreadableRows");
  });

  it.each(RATES)("gives the dollar cost and gain whatever the rate is (%o)", (fx) => {
    const r = inDollars(p, "AAPL", 200, fx);
    // Paid 1802 + 86. Sold 4 of the first 10 for 839 net: cost 720.80.
    expect(r.shares).toBeCloseTo(6.5, 9);
    expect(r.cost).toBeCloseTo(1802 * 0.6 + 86, 6);
    expect(r.pl).toBeCloseTo(6.5 * 200 - (1802 * 0.6 + 86), 6);
    expect(r.realized).toBeCloseTo(839 - 720.8, 6);
  });

  it("books the realized gain in its year", () => {
    expect(computeRealizedPLByYear(p.transactions)[0]).toMatchObject({ year: 2024 });
    expect(computeRealizedPLByYear(p.transactions)[0].total).toBeCloseTo(118.2, 6);
  });
});

describe("other shapes of trade list", () => {
  it("reads parenthesised amounts, codes and splits", () => {
    const p = parseWorkbook(
      csv(`Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount
1/20/2024,1/20/2024,1/22/2024,NVDA,NVIDIA,Buy,2,$600.00,"($1,200.00)"
2/20/2024,2/20/2024,2/22/2024,NVDA,NVIDIA,Sell,1,$700.00,$700.00
6/10/2024,6/10/2024,6/10/2024,NVDA,NVIDIA,SPL,9,,
2/21/2024,2/21/2024,2/22/2024,NVDA,NVDA 3/15/2024 Call $900.00,BTO,1,$5.00,($500.04)
2/25/2024,2/25/2024,2/25/2024,,ACH Deposit,ACH,,,"$1,000.00"
`),
    );
    expect(inDollars(p, "NVDA", 800, { EUR: 1.1 })).toEqual({
      shares: 1,
      cost: expect.closeTo(600, 6),
      pl: expect.closeTo(200, 6),
      realized: expect.closeTo(100, 6),
    });
    expect(p.notices.find((n) => n.code === "corporateActions")?.list).toBe("NVDA");
    expect(codes(p)).toContain("unsupportedTrades");
  });

  it("tells a long action text apart from the company's name", () => {
    const p = parseWorkbook(
      csv(`

Run Date,Action,Symbol,Description,Type,Quantity,Price ($),Commission ($),Fees ($),Amount ($),Settlement Date
 01/15/2024,"YOU BOUGHT BEST BUY CO INC (BBY) (Cash)", BBY,"BEST BUY CO INC",Cash,5,70,,,-350,01/17/2024
 02/15/2024,"DIVIDEND RECEIVED BEST BUY CO INC (BBY) (Cash)", BBY,"BEST BUY CO INC",Cash,,,,,4.6,
 02/16/2024,"PURCHASE INTO CORE ACCOUNT MONEY MARKET (SPAXX)", SPAXX,"MONEY MARKET",Cash,4.6,1,,,-4.6,
 03/15/2024,"YOU SOLD BEST BUY CO INC (BBY) (Cash)", BBY,"BEST BUY CO INC",Cash,-2,80,,,160,03/18/2024

"The data in this file is provided for information only, and is not advice."
`),
    );
    expect(p.transactions).toHaveLength(2);
    expect(p.currency.code).toBe("USD");
    expect(p.transactions[1]).toMatchObject({ sellShares: 2, sellValue: 160 });
    expect(p.transactions[1].result).toBeCloseTo(20, 9);
  });

  it("takes the sign when there is no action column", () => {
    const p = parseWorkbook(csv("Trade Date,Symbol,Quantity,Price\n2024-01-02,KO,10,60\n2024-02-02,KO,-4,65\n"));
    expect(p.transactions[1]).toMatchObject({ sellShares: 4, result: 20 });
  });

  it("adds identical fills of one order instead of dropping one", () => {
    const p = parseWorkbook(
      csv("Date,Action,Symbol,Quantity,Price\n01/15/2024,Buy,KO,10,60\n01/15/2024,Buy,KO,10,60\n"),
    );
    expect(aggregatePositions(p.transactions)[0]).toMatchObject({ shares: 20, totalCost: 1200 });
  });

  it("does not invent a gain when the purchase is missing", () => {
    const p = parseWorkbook(csv("Date,Action,Symbol,Quantity,Price\n01/15/2024,Sell,KO,10,60\n"));
    expect(p.transactions[0].result).toBeNull();
    expect(p.notices).toContainEqual({ code: "missingPurchases", list: "KO" });
  });

  it("reports a trade it can't read", () => {
    const p = parseWorkbook(
      csv("Date,Action,Symbol,Quantity,Price\n01/15/2024,Buy,KO,10,60\n01/16/2024,Buy,PEP,,60\n"),
    );
    expect(p.notices).toContainEqual({ code: "unreadableRows", count: 1, list: "3" });
  });
});

describe("holdings and closed lots", () => {
  const HOLDINGS = [
    ["Account Number", "Symbol", "Description", "Quantity", "Last Price", "Current Value", "Cost Basis Total", "Average Cost Basis", "Type"],
    ["X1", "SPAXX**", "MONEY MARKET", null, null, "$500.00", null, null, "Cash"],
    ["X1", "MSFT", "MICROSOFT CORP", 4, "$400.00", "$1,600.00", "$1,200.00", "$300.00", "Margin"],
    ["Account Total", null, null, null, null, "$2,100.00", null, null, null],
  ];

  it.each(RATES)("uses the cost basis, never the last price (%o)", (fx) => {
    const p = parseWorkbook(xlsx({ Positions: HOLDINGS }), { fallbackCurrency: "EUR" });
    expect(p.transactions).toHaveLength(1);
    expect(inDollars(p, "MSFT", 400, fx)).toMatchObject({
      cost: expect.closeTo(1200, 6),
      pl: expect.closeTo(400, 6),
    });
  });

  it("refuses a list with only current prices", () => {
    for (const col of ["Last Price", "Market Value"]) {
      const p = parseWorkbook(xlsx({ Positions: [["Symbol", "Quantity", col], ["MSFT", 4, 400]] }));
      expect(p.transactions).toEqual([]);
      expect(codes(p)).toEqual(["noCost"]);
    }
  });

  it("reads closed lots with the broker's gain", () => {
    const p = parseWorkbook(
      csv(`Symbol,Quantity,Date Acquired,Date Sold,Proceeds,Cost Basis,Gain/Loss
TSLA,5,01/15/2023,06/20/2024,"$1,000.00","$1,250.00",($250.00)
KO,10,Various,06/21/2024,$600.00,$500.00,$100.00
`),
    );
    expect(p.transactions.map((t) => [t.ticker, t.buyDate, t.sellDate, t.result])).toEqual([
      ["TSLA", "2023-01-15", "2024-06-20", -250],
      ["KO", null, "2024-06-21", 100],
    ]);
    expect(aggregatePositions(p.transactions).every((x) => !x.isOpen)).toBe(true);
  });
});

describe("currency", () => {
  const plain = "Symbol,Shares,Average Cost\nKO,10,60\n";

  it("asks when the file doesn't say, starting from the page's currency", () => {
    const usd = parseWorkbook(csv(plain), { fallbackCurrency: "USD" });
    expect(usd.currency).toEqual({ code: "USD", source: "assumed" });
    const eur = parseWorkbook(csv(plain), { fallbackCurrency: "EUR" });
    expect(eur.currency).toEqual({ code: "EUR", source: "assumed" });
    expect(hasForeignCurrency(eur.transactions)).toBe(false);
    expect(hasForeignCurrency(withCurrency(usd, "EUR").transactions)).toBe(false);
    expect(withCurrency(eur, "USD").transactions[0].currency).toBe("USD");
  });

  it("follows a currency column row by row, pence included", () => {
    const p = parseWorkbook(
      csv("Symbol,Shares,Average Cost,Currency\nKO,10,60,USD\nSAN.MC,10,4,EUR\nVOD.L,100,70,GBp\nRY.TO,1,130,CAD\n"),
    );
    expect(p.currency.code).toBeNull();
    expect(p.transactions.map((t) => [t.ticker, t.currency, t.buyPrice])).toEqual([
      ["KO", "USD", 60],
      ["SAN.MC", null, 4],
      ["VOD.L", "GBP", 0.7],
    ]);
    expect(p.notices).toContainEqual({ code: "unsupportedCurrency", list: "CAD" });
  });

  it("reads the dollar sign of an Excel number format", () => {
    const p = parseWorkbook(
      xlsx({ Sheet1: [["Symbol", "Shares", "Average Cost"], ["KO", 10, 60]] }, (wb) => {
        wb.Sheets.Sheet1.C2.z = '"$"#,##0.00';
      }),
      { fallbackCurrency: "EUR" },
    );
    expect(p.currency).toEqual({ code: "USD", source: "file" });
  });

  it("shows nothing, not a wrong number, without an exchange rate", () => {
    const p = parseWorkbook(csv(plain), { fallbackCurrency: "USD" });
    const [pos] = aggregatePositions(transactionsIn(p.transactions, "EUR", {}));
    expect(pos.isOpen).toBe(true);
    const row = buildPositionRow({
      ...pos, quote: { price: 70, currency: "USD" }, displayCurrency: "USD", fxRates: {},
    });
    expect([row.cost, row.pl]).toEqual([null, null]);
  });

  it("adds up a position bought in dollars and in euros", () => {
    const p = parseWorkbook(csv("Symbol,Shares,Average Cost,Currency\nKO,10,60,USD\nKO,10,50,EUR\n"));
    const [pos] = aggregatePositions(transactionsIn(p.transactions, "EUR", { EUR: 1.2 }));
    expect(pos.totalCost).toBeCloseTo(1000, 6);
  });
});

describe("TrimmTrack's own template is read as before", () => {
  const HEAD = ["Nom", "Nº títols", "Preu compra", "Valor compra", "Data compra", "Nº títols", "Preu venda", "Valor venda", "Data venda", "Resultat"];
  const ROWS = [
    ["AAPL", 10, 100, 1000, 45306, null, null, null, null, null],
    ["AAPL", null, null, null, null, 4, 150, 600, 45463, 200],
  ];
  const expected = [
    { ticker: "AAPL", shares: 10, buyPrice: 100, buyValue: 1000, buyDate: "2024-01-15", sellShares: null },
    { ticker: "AAPL", shares: 0, buyPrice: null, sellShares: 4, sellValue: 600, sellDate: "2024-06-20", result: 200 },
  ];

  it("in Excel, in euros", () => {
    const p = parseWorkbook(xlsx({ "Portfolio 1 (TR)": [[], [], HEAD, ...ROWS] }), { fallbackCurrency: "USD" });
    expect(p.transactions).toMatchObject(expected);
    expect(p.currency).toEqual({ code: "EUR", source: "assumed" });
    expect(p.notices).toEqual([]);
    // Same array back: nothing is converted for a euro portfolio in euros.
    expect(transactionsIn(p.transactions, "EUR", {})).toBe(p.transactions);
  });

  it("with its headers in English", () => {
    const head = ["Name", "Shares", "Buy price", "Buy value", "Buy date", "Shares", "Sell price", "Sell value", "Sell date", "Result"];
    expect(parseWorkbook(xlsx({ "Portfolio 1": [head, ...ROWS] })).transactions).toMatchObject(expected);
  });

  it("as a CSV saved by a Catalan or Spanish Excel", () => {
    const p = parseWorkbook(
      csv(`${HEAD.join(";")}\nAAPL;10;100,00;1.000,00;15/01/2024;;;;;\nAAPL;;;;;4;150,00;600,00;20/06/2024;200,00\n`),
    );
    expect(p.transactions).toMatchObject(expected);
  });

  it("keeps the holdings snapshot", () => {
    const p = parseWorkbook(xlsx({ Accions: [["Nom", "Nº Titols", "Preu compra", "Valor"], ["AAPL", 10, 100, 1000]] }));
    expect(p.transactions).toMatchObject([{ ticker: "AAPL", shares: 10, buyPrice: 100, buyValue: 1000 }]);
    expect(p.currency.code).toBe("EUR");
  });
});

describe("cells", () => {
  it.each([
    ["$1,234.56", false, 1234.56],
    ["($1,234.56)", false, -1234.56],
    ["-$5", false, -5],
    ["1,234", false, 1234],
    ["10,5", false, 10.5],
    ["1.234,56 €", false, 1234.56],
    ["1.234", true, 1234],
    ["USD 12.50", false, 12.5],
    ["--", false, null],
    ["n/a", false, null],
    ["12%", false, null],
  ])("amount %s", (s, comma, n) => expect(parseAmount(s, comma)).toBe(n));

  it.each([
    ["01/15/2024", false, "2024-01-15"],
    ["15/01/2024", true, "2024-01-15"],
    ["1/5/24", false, "2024-01-05"],
    ["2024-01-15T10:30:00Z", false, "2024-01-15"],
    ["Jan 15, 2024", false, "2024-01-15"],
    ["15-Jan-2024", false, "2024-01-15"],
    ["02/30/2024", false, null],
    ["Various", false, null],
  ])("date %s", (s, dayFirst, d) => expect(parseDate(s, dayFirst)).toBe(d));

  it("warns only when every date could be read both ways", () => {
    const one = (d: string) => codes(parseWorkbook(csv(`Date,Action,Symbol,Quantity,Price\n${d},Buy,KO,1,$60\n`)));
    expect(one("03/04/2024")).toEqual(["ambiguousDates"]);
    expect(one("03/14/2024")).toEqual([]);
    expect(one("14/03/2024")).toEqual([]);
  });

  it("offers CSV in the file picker", () => {
    expect(SPREADSHEET_ACCEPT.split(",")).toEqual(expect.arrayContaining([".csv", "text/csv"]));
  });
});
