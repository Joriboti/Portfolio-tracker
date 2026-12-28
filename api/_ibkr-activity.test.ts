import { describe, expect, it } from "vitest";
import { parseActivity } from "./_ibkr-activity";
import { parseStatement, mergePositions, toYahooTicker } from "./_ibkr-core";

// A made-up account, with the attributes of a Flex Activity statement.
const wrap = (body: string, base = "EUR") => `<FlexQueryResponse queryName="TrimmTrack" type="AF"><FlexStatements count="1">
<FlexStatement accountId="U1234567" fromDate="20240101" toDate="20241231" period="LastYear">
<AccountInformation accountId="U1234567" currency="${base}" />${body}</FlexStatement></FlexStatements></FlexQueryResponse>`;
const trade = (a: Record<string, string>) =>
  `<Trade ${Object.entries({
    currency: "USD", fxRateToBase: "0.9", assetCategory: "STK", symbol: "AAPL", conid: "265598", listingExchange: "NASDAQ",
    tradeDate: "20240115", quantity: "10", tradePrice: "180", proceeds: "-1800", taxes: "0", ibCommission: "-1",
    ibCommissionCurrency: "USD", fifoPnlRealized: "0", transactionID: "1", openCloseIndicator: "O", levelOfDetail: "EXECUTION", ...a,
  }).map(([k, v]) => `${k}="${v}"`).join(" ")} />`;
const cash = (a: Record<string, string>) =>
  `<CashTransaction ${Object.entries({
    currency: "USD", fxRateToBase: "0.9", assetCategory: "STK", symbol: "AAPL", conid: "265598", listingExchange: "NASDAQ",
    dateTime: "20240516;202000", amount: "10", type: "Dividends", transactionID: "9", levelOfDetail: "DETAIL", ...a,
  }).map(([k, v]) => `${k}="${v}"`).join(" ")} />`;

describe("trades", () => {
  const a = parseActivity(
    wrap(`<Trades>
${trade({})}
${trade({ transactionID: "2", tradeDate: "2024-03-01", quantity: "-4", tradePrice: "200", proceeds: "800", fifoPnlRealized: "78.6", openCloseIndicator: "C" })}
${trade({ transactionID: "3", symbol: "ITX", conid: "7", currency: "EUR", fxRateToBase: "1", listingExchange: "BM", ibCommission: "-3", ibCommissionCurrency: "EUR", taxes: "-0.76", proceeds: "-380", quantity: "10", tradePrice: "38" })}
${trade({ transactionID: "4", symbol: "7203", conid: "8", currency: "JPY", fxRateToBase: "0.006", proceeds: "-100000", ibCommission: "-0.6", ibCommissionCurrency: "EUR" })}
${trade({ transactionID: "5", symbol: "AAPL 240621C200", assetCategory: "OPT" })}
${trade({ transactionID: "6", symbol: "EUR.USD", assetCategory: "CASH" })}
${trade({ transactionID: "7", symbol: "TSLA", conid: "9", quantity: "-1", openCloseIndicator: "O" })}
${trade({ transactionID: "8", tradeDate: "15/01/2024", symbol: "BAD", conid: "10" })}
<Order ${trade({}).slice(7)}<Lot ${trade({ levelOfDetail: "CLOSED_LOT" }).slice(7)}
</Trades><CashTransactions />`),
  );

  it("adds the commission and taxes to a purchase and takes them off a sale", () => {
    expect(a.trades.map((t) => t.externalId)).toEqual(["trade:1", "trade:2", "trade:3", "trade:4"]);
    expect(a.trades[0]).toMatchObject({ side: "buy", ticker: "AAPL", shares: 10, value: 1801, fees: 1, currency: "USD", date: "2024-01-15", result: null });
    expect(a.trades[1]).toMatchObject({ side: "sell", shares: 4, value: 799, fees: 1, result: 78.6, date: "2024-03-01" });
    expect(a.trades[2]).toMatchObject({ ticker: "ITX.MC", currency: "EUR" });
    expect(a.trades[2].value).toBeCloseTo(383.76, 9);
  });

  it("brings a currency the site can't hold to the account's, at that day's rate", () => {
    expect(a.trades[3].currency).toBe("EUR");
    expect(a.trades[3].value).toBeCloseTo(600.6, 6);
    expect(a.trades[3].fees).toBeCloseTo(0.6, 9);
  });

  it("leaves out options, short sales and currency exchange, and says so", () => {
    expect(a.notices).toEqual([
      { code: "unsupported", list: "AAPL 240621C200, TSLA" },
      { code: "unreadable", list: "BAD" },
    ]);
    expect(a.missing).toEqual([]);
  });

  it("notices a query without the sections it needs", () => {
    expect(parseActivity(wrap("<OpenPositions />")).missing).toEqual(["Trades", "Cash Transactions"]);
  });
});

describe("income", () => {
  const rows = [
    cash({ amount: "10" }),
    cash({ amount: "-1.5", type: "Withholding Tax", transactionID: "10" }),
    cash({ amount: "8.5", levelOfDetail: "SUMMARY" }),
    cash({ symbol: "", conid: "", currency: "EUR", fxRateToBase: "1", amount: "5", type: "Broker Interest Received", dateTime: "20240605" }),
    cash({ symbol: "", conid: "", currency: "EUR", fxRateToBase: "1", amount: "-1", type: "Withholding Tax", dateTime: "20240605" }),
    cash({ symbol: "", conid: "", amount: "-7", type: "Broker Interest Paid" }),
    cash({ symbol: "", conid: "", amount: "1000", type: "Deposits/Withdrawals" }),
  ].join("");

  it("joins a dividend with its tax, in euros at the day's rate", () => {
    const a = parseActivity(wrap(`<Trades /><CashTransactions>${rows}</CashTransactions>`));
    expect(a.dividends).toHaveLength(1);
    expect(a.dividends[0]).toMatchObject({ ticker: "AAPL", date: "2024-05-16", currency: "EUR" });
    expect(a.dividends[0].gross).toBeCloseTo(9, 9);
    expect(a.dividends[0].withholding).toBeCloseTo(1.35, 9);
    expect(a.dividends[0].amount).toBeCloseTo(7.65, 9);
    expect(a.interests).toEqual([{ externalId: "interest:2024-06-05:EUR", date: "2024-06-05", amount: 4, currency: "EUR" }]);
  });

  it("keeps the original currency in an account that isn't in euros", () => {
    const a = parseActivity(wrap(`<Trades /><CashTransactions>${cash({ fxRateToBase: "1" })}</CashTransactions>`, "USD"));
    expect(a.dividends[0]).toMatchObject({ gross: 10, withholding: 0, amount: 10, currency: "USD" });
  });
});

describe("symbols and holdings", () => {
  const yahoo = (symbol: string, listingExchange: string) =>
    toYahooTicker({ symbol, listingExchange, currency: "X", assetCategory: "STK" });
  it("writes them the way the rest of the site does", () => {
    expect([yahoo("BP.", "LSE"), yahoo("700", "SEHK"), yahoo("BRK B", "NYSE")]).toEqual(["BP.L", "0700.HK", "BRK-B"]);
  });
  it("counts a holding once when lots are listed under it", () => {
    const s = parseStatement(
      wrap(`<OpenPositions><OpenPosition symbol="KO" conid="1" currency="USD" position="5" levelOfDetail="SUMMARY" />
<OpenPosition symbol="KO" conid="1" currency="USD" position="5" levelOfDetail="LOT" /></OpenPositions>`),
    );
    expect(s.ok && mergePositions(s.positions).map((p) => p.quantity)).toEqual([5]);
  });
});
