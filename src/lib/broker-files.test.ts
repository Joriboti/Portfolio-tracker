import { describe, expect, it } from "vitest";
import { aggregatePositions, parseWorkbook, withTickers } from "./excel-parser";
import { pickListing, resolveIsins } from "./broker-files";

// Made-up accounts, laid out like each broker's own export.
const read = (text: string) => parseWorkbook(new TextEncoder().encode(text).buffer as ArrayBuffer);
const codes = (p: ReturnType<typeof read>) => p.notices.map((n) => n.code);

describe("Trading 212", () => {
  const p = read(`Action,Time,ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),Withholding tax,Currency (Withholding tax),Stamp duty reserve tax,Currency (Stamp duty reserve tax),Currency conversion fee,Currency (Currency conversion fee)
Deposit,2024-01-02 09:00:00,,,,"Bank",x1,,,,,,,500.00,"EUR",,,,,,
Market buy,2024-01-10 15:30:00,US4581401001,INTC,"Intel",,E1,4.0000000000,50.0000000000,USD,1.10000000,,,182.09,"EUR",,,,,0.27,"EUR"
Limit buy,2024-01-11 11:32:02,GB0007980591,BP,"BP",,E2,10.0000000000,460.0000000000,GBX,86.00000000,,,53.90,"EUR",,,0.26,"EUR",0.08,"EUR"
Market sell,2024-06-12 15:59:21,US4581401001,INTC,"Intel",,E3,1.0000000000,60.0000000000,USD,1.08000000,9.94,"EUR",55.47,"EUR",,,,,0.09,"EUR"
Dividend (Ordinary),2024-03-01 10:00:00,US4581401001,INTC,"Intel",,,4.0000000000,0.1250000000,USD,Not available,,,0.39,"EUR",0.08,"USD",,,,
Interest on cash,2024-05-20 21:03:28,,,,"Interest on cash",i1,,,,,,,0.03,"EUR",,,,,,
Stock split open,2024-07-01 08:00:00,US0000000001,ABC,"Abc",,E4,10,1,USD,1,,,0,"EUR",,,,,,
`);

  it("books what the account paid, fees included, in the account's currency", () => {
    expect(p.currency).toEqual({ code: "EUR", source: "file" });
    const [intel, bp, sale] = p.transactions;
    expect(intel).toMatchObject({ ticker: "US4581401001", shares: 4, buyValue: 182.09, buyFees: 0.27, buyDate: "2024-01-10", currency: null });
    expect(bp.buyFees).toBeCloseTo(0.34, 9);
    expect(sale).toMatchObject({ shares: 0, sellShares: 1, sellValue: 55.47, sellFees: 0.09 });
  });

  it("works the gain out first in, first out, not with the file's average", () => {
    expect(p.transactions[2].result).toBeCloseTo(55.47 - 182.09 / 4, 9);
  });

  it("reads dividends and interest, and doesn't guess tax in another currency", () => {
    expect(p.dividends).toEqual([
      { ticker: "US4581401001", date: "2024-03-01", amount: 0.39, currency: null, withholding: null, gross: null },
    ]);
    expect(p.interests).toEqual([{ date: "2024-05-20", amount: 0.03, currency: null }]);
  });

  it("says what it left out", () => {
    expect(p.notices).toEqual([
      { code: "corporateActions", list: "ABC" },
      { code: "skippedRows", count: 1 },
    ]);
  });

  it("states withheld tax when it is in the account's currency, and takes the new date column", () => {
    const usd = read(`Action,Time (UTC),ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share),Exchange rate,Total,Currency (Total),Withholding tax,Currency (Withholding tax)
Market buy,2026-07-24 01:16:11+00:00,US4581401001,INTC,Intel,2,20,USD,1,40.00,USD,,
Dividend (Ordinary),2026-08-01 01:16:11+00:00,US4581401001,INTC,Intel,2,1,USD,1,1.70,USD,0.30,USD
`);
    expect(usd.transactions[0]).toMatchObject({ buyDate: "2026-07-24", currency: "USD" });
    expect(usd.dividends[0]).toMatchObject({ amount: 1.7, withholding: 0.3, gross: 2, currency: "USD" });
  });
});

describe("Trade Republic", () => {
  const p = read(`"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description","transaction_id"
"2024-01-10T10:00:00Z","2024-01-10","DEFAULT","TRADING","BUY","STOCK","Inditex","ES0148396007","10","38.00","-380.00","-1.00","-0.76","EUR","","","","",a
"2024-02-10T10:00:00Z","2024-02-10","DEFAULT","TRADING","BUY","CRYPTO","Bitcoin","XF000BTC0017","0.01","40000","-400.00","-1.00","","EUR","","","","",b
"2024-05-02T10:00:00Z","2024-05-02","DEFAULT","CASH","DIVIDEND","STOCK","Inditex","ES0148396007","10","","7.70","","-1.46","EUR","","","","",c
"2024-06-10T10:00:00Z","2024-06-10","DEFAULT","TRADING","SELL","STOCK","Inditex","ES0148396007","-4","45.00","180.00","-1.00","","EUR","","","","",d
"2024-06-11T10:00:00Z","2024-06-11","DEFAULT","TRADING","BUY","DERIVATIVE","Turbo DAX","DE000XX00001","100","1","-100","-1","","EUR","","","","",e
"2024-07-01T10:00:00Z","2024-07-01","DEFAULT","CASH","INTEREST_PAYMENT","","","","","","2.00","","-0.38","EUR","","","","",f
"2024-07-02T10:00:00Z","2024-07-02","DEFAULT","CASH","CARD_TRANSACTION","","Shop","","","","-12.00","","","EUR","","","","",g
"2024-08-02T10:00:00Z","2024-08-02","DEFAULT","CORPORATE_ACTION","SPLIT","STOCK","Nvidia","US67066G1040","9","","","","","EUR","","","","",h
`);

  it("adds fees and purchase tax to the cost and takes the fee off the sale", () => {
    const [buy, btc, sell] = p.transactions;
    expect(buy).toMatchObject({ ticker: "ES0148396007", shares: 10, buyFees: 1 });
    expect(buy.buyValue).toBeCloseTo(381.76, 9);
    expect(btc.ticker).toBe("BTC");
    expect(sell).toMatchObject({ sellShares: 4, sellValue: 179, sellFees: 1 });
    expect(sell.result).toBeCloseTo(179 - 381.76 * 0.4, 9);
  });

  it("splits a dividend into gross, tax and what arrived", () => {
    expect(p.dividends[0]).toMatchObject({ gross: 7.7, withholding: 1.46, date: "2024-05-02" });
    expect(p.dividends[0].amount).toBeCloseTo(6.24, 9);
    expect(p.interests[0].amount).toBeCloseTo(1.62, 9);
  });

  it("says what it left out", () => {
    expect(codes(p)).toEqual(["unsupportedTrades", "corporateActions", "skippedRows"]);
  });
});

describe("Revolut", () => {
  const p = read(`Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate
2024-01-02T09:00:00.000Z,,CASH TOP-UP,,,USD 1000,USD,1.09
2024-01-06T09:02:14.772Z,BRK.B,BUY - MARKET,0.5,USD 360,USD 180.25,USD,1.09
2024-03-06T09:02:14.772Z,BRK.B,SELL - MARKET,0.2,"$400.00","$79.90",USD,1.09
2024-04-06T09:02:14.772Z,KO,DIVIDEND,,,$0.46,USD,1.08
2024-06-06T09:02:14.772Z,NVDA,STOCK SPLIT,9,,USD 0,USD,1.08
`);
  it("reads trades and dividends in dollars", () => {
    expect(p.transactions).toHaveLength(2);
    expect(p.transactions[0]).toMatchObject({ ticker: "BRK-B", shares: 0.5, buyValue: 180.25, buyFees: null, currency: "USD" });
    expect(p.transactions[1].result).toBeCloseTo(79.9 - 180.25 * 0.4, 9);
    expect(p.dividends).toEqual([
      { ticker: "KO", date: "2024-04-06", amount: 0.46, currency: "USD", gross: null, withholding: null },
    ]);
    expect(codes(p)).toEqual(["corporateActions", "skippedRows"]);
  });
});

describe("DEGIRO", () => {
  const spanish = `Fecha,Hora,Producto,ISIN,Bolsa de referencia,Centro de ejecución,Número,Precio,,Valor local,,Valor,,Tipo de cambio,Costes de transacción y/o externos,,Total,,ID Orden
10-06-2024,15:30,INTEL CORP,US4581401001,NDQ,XNAS,-1,"60,0000",USD,"60,00",USD,"55,50",EUR,"1,0810","-2,00",EUR,"53,50",EUR,,b-2
10-01-2024,15:30,INTEL CORP,US4581401001,NDQ,XNAS,4,"50,0000",USD,"-200,00",USD,"-1.181,80",EUR,"1,1000","-2,00",EUR,"-1.183,80",EUR,,a-1
01-07-2024,00:00,NVIDIA,US67066G1040,NDQ,,-1,"1200,0000",USD,"1200,00",USD,"1100,00",EUR,"1,0810",,EUR,"1100,00",EUR,,
`;
  const english = `Date,Time,Product,ISIN,Reference exchange,Venue,Quantity,Price,,Local value,,Value EUR,Exchange rate,AutoFX Fee,Transaction and/or third party fees EUR,Total EUR,Order ID,
10-01-2026,15:30,INTEL CORP,US4581401001,NDQ,XNAS,4,50.0000,USD,-200.00,USD,-181.80,1.1000,-0.45,-2.00,-184.25,a-1,
`;
  it("reads the Spanish file, with decimal commas", () => {
    const p = read(spanish);
    expect(p.transactions.map((t) => [t.shares, t.buyValue, t.sellShares, t.sellValue, t.buyDate ?? t.sellDate])).toEqual([
      [4, 1183.8, null, null, "2024-01-10"],
      [0, null, 1, 53.5, "2024-06-10"],
    ]);
    expect(p.transactions[0]).toMatchObject({ buyFees: 2, currency: null });
    expect(codes(p)).toEqual(["corporateActions"]);
  });
  it("reads the English file, with the currency in the header", () => {
    const p = read(english);
    expect(p.transactions[0]).toMatchObject({ shares: 4, buyValue: 184.25, buyDate: "2026-01-10" });
    expect(p.transactions[0].buyFees).toBeCloseTo(2.45, 9);
  });
});

describe("from ISIN to ticker", () => {
  it("prefers the listing the file names, then the market of its currency", () => {
    const found = [{ symbol: "VWRA.L" }, { symbol: "VWCE.DE" }, { symbol: "IE00BK5BQT80.SG" }];
    expect(pickListing({ name: null, symbol: "VWCE", currency: "EUR" }, found)).toBe("VWCE.DE");
    expect(pickListing({ name: null, symbol: null, currency: "EUR" }, found)).toBe("VWCE.DE");
    expect(pickListing({ name: null, symbol: null, currency: "JPY" }, found)).toBe("VWRA.L");
    expect(pickListing({ name: null, symbol: null, currency: "EUR" }, [found[2]])).toBeNull();
  });

  it("renames trades and dividends alike and reports what nobody knows", async () => {
    const p = read(`Action,Time,ISIN,Ticker,Name,No. of shares,Total,Currency (Total)
Market buy,2024-01-10 15:30:00,US30303M1027,FB,Meta,1,300,EUR
Dividend (Ordinary),2024-02-10 15:30:00,US30303M1027,FB,Meta,1,0.4,EUR
Market buy,2024-01-10 15:30:00,XX0000000001,,Nobody Inc,1,10,EUR
`);
    const { tickers, unknown } = await resolveIsins(p.isins, async (isin) =>
      isin === "US30303M1027" ? [{ symbol: "META" }] : [],
    );
    const named = withTickers(p, tickers, unknown);
    expect(aggregatePositions(named.transactions).map((x) => x.ticker)).toEqual(["META", "XX0000000001"]);
    expect(named.dividends[0].ticker).toBe("META");
    expect(named.notices).toContainEqual({ code: "unknownIsin", list: "Nobody Inc" });
  });
});
