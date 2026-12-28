// Trades, dividends and interest out of an Interactive Brokers Flex statement.
// Pure: the network is in _ibkr-fetch.ts and the database in _broker-sync.ts.
//
// Amounts stay in the currency of the trade. Income goes to euros when that is
// the account's own currency, because the statement brings the rate of the day.

import { attr, num, parseStatement, toYahooTicker } from "./_ibkr-core.js";

const BOOK_CURRENCIES = new Set(["EUR", "USD", "GBP", "CHF"]);
const SHARES = new Set(["STK", "FUND", "ETF", "CRYPTO"]);

export type TradeRow = {
  externalId: string;
  instrument: string;
  ticker: string;
  side: "buy" | "sell";
  date: string;
  shares: number;
  /** Money in or out, fees included. */
  value: number;
  fees: number | null;
  /** The gain of a sale, first in first out, as the broker worked it out. */
  result: number | null;
  currency: string;
};
export type DividendRow = {
  externalId: string;
  instrument: string;
  ticker: string;
  date: string;
  /** gross − withholding. */
  amount: number;
  gross: number;
  withholding: number;
  currency: string;
};
export type InterestRow = { externalId: string; date: string; amount: number; currency: string };

export type ActivityNotice = { code: "unsupported" | "corporateActions" | "unreadable" | "currency"; list: string };

export type Activity = {
  account: string | null;
  trades: TradeRow[];
  dividends: DividendRow[];
  interests: InterestRow[];
  notices: ActivityNotice[];
  /** Shares held at the end of the statement, or null when it doesn't list them. */
  positions: Array<{ instrument: string; ticker: string; shares: number }> | null;
  /** Sections the query needs and doesn't have. */
  missing: string[];
};

function tags(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<${name}\\s([^>]*?)/?>`, "g"))].map((m) => m[1]);
}
const hasSection = (xml: string, name: string) => new RegExp(`<${name}[\\s/>]`).test(xml);

/** "20240115;093000" and "2024-01-15, 09:30" → 2024-01-15. */
function day(v: string | null): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(v?.trim() ?? "");
  return m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function baseCurrency(xml: string, rows: string[]): string | null {
  const stated = tags(xml, "AccountInformation").map((t) => attr(t, "currency")).find(Boolean);
  if (stated) return stated;
  const own = rows.find((t) => num(attr(t, "fxRateToBase")) === 1);
  return own ? attr(own, "currency") : null;
}

export function parseActivity(xml: string): Activity {
  const statement = parseStatement(xml);
  if (!statement.ok) throw new Error(statement.message);

  const tradeTags = tags(xml, "Trade").filter((t) => /^(execution)?$/i.test(attr(t, "levelOfDetail") ?? ""));
  let cashTags = tags(xml, "CashTransaction");
  // With "Summary" and "Detail" both ticked, every payment comes twice.
  if (cashTags.some((t) => /^detail$/i.test(attr(t, "levelOfDetail") ?? ""))) {
    cashTags = cashTags.filter((t) => !/^summary$/i.test(attr(t, "levelOfDetail") ?? ""));
  }
  const base = baseCurrency(xml, [...tradeTags, ...cashTags]);

  const unsupported = new Set<string>();
  const corporate = new Set<string>();
  const unreadable = new Set<string>();
  const currencies = new Set<string>();

  const instrumentOf = (t: string) => attr(t, "conid") || attr(t, "isin") || attr(t, "symbol") || "";
  const tickerOf = (t: string) =>
    toYahooTicker({
      symbol: attr(t, "symbol") ?? "",
      currency: attr(t, "currency") ?? "USD",
      assetCategory: attr(t, "assetCategory"),
      listingExchange: attr(t, "listingExchange"),
    });
  /** What to multiply by, and the currency it ends up in. */
  const unit = (t: string, preferEur: boolean): { factor: number; currency: string } | null => {
    const currency = (attr(t, "currency") ?? "").toUpperCase();
    const rate = num(attr(t, "fxRateToBase"));
    if (currency === "EUR" || (BOOK_CURRENCIES.has(currency) && !(preferEur && base === "EUR" && rate))) {
      return { factor: 1, currency };
    }
    if (rate && base && BOOK_CURRENCIES.has(base)) return { factor: rate, currency: base };
    currencies.add(currency || "?");
    return null;
  };

  const trades: TradeRow[] = [];
  for (const t of tradeTags) {
    const symbol = attr(t, "symbol") ?? "";
    const category = attr(t, "assetCategory") ?? "STK";
    if (category === "CASH") continue; // currency exchange
    const quantity = num(attr(t, "quantity"));
    const side = quantity != null && quantity < 0 ? "sell" : "buy";
    const opens = attr(t, "openCloseIndicator") ?? "";
    // Short sales open with a sale and close with a purchase.
    if (!SHARES.has(category) || (side === "sell" && opens === "O") || (side === "buy" && opens === "C")) {
      unsupported.add(symbol);
      continue;
    }
    const date = day(attr(t, "tradeDate") ?? attr(t, "dateTime"));
    const price = num(attr(t, "tradePrice"));
    const id = attr(t, "transactionID") || attr(t, "tradeID") || attr(t, "ibExecID");
    if (!symbol || !quantity || !date || price == null || !id) {
      unreadable.add(symbol || "?");
      continue;
    }
    const to = unit(t, false);
    if (!to) continue;
    const shares = Math.abs(quantity);
    const gross = Math.abs(num(attr(t, "proceeds")) ?? price * shares);
    // The commission can be charged in the account's currency.
    let fees = num(attr(t, "ibCommission"));
    if (fees != null) {
      const feeCurrency = attr(t, "ibCommissionCurrency") || attr(t, "currency");
      const rate = num(attr(t, "fxRateToBase"));
      if (fees !== 0 && feeCurrency !== attr(t, "currency")) fees = feeCurrency === base && rate ? fees / rate : null;
      if (fees != null) fees = -fees - (num(attr(t, "taxes")) ?? 0);
    }
    const value = side === "buy" ? gross + (fees ?? 0) : gross - (fees ?? 0);
    const result = num(attr(t, "fifoPnlRealized"));
    trades.push({
      externalId: `trade:${id}`,
      instrument: instrumentOf(t),
      ticker: tickerOf(t),
      side, date, shares,
      value: value * to.factor,
      fees: fees == null ? null : fees * to.factor,
      result: side === "sell" && result != null ? result * to.factor : null,
      currency: to.currency,
    });
  }

  // A dividend and its tax are separate lines of the same day.
  const dividends = new Map<string, DividendRow>();
  const interests = new Map<string, InterestRow>();
  for (const t of cashTags) {
    const type = (attr(t, "type") ?? "").toLowerCase();
    const isDividend = /dividend/.test(type);
    const isTax = /withholding/.test(type);
    const isInterest = /^broker interest received/.test(type);
    if (!isDividend && !isTax && !isInterest) continue;
    const symbol = attr(t, "symbol") ?? "";
    const date = day(attr(t, "dateTime") ?? attr(t, "settleDate") ?? attr(t, "reportDate"));
    const paid = num(attr(t, "amount"));
    if (!date || paid == null || (isDividend && !symbol)) {
      unreadable.add(symbol || type);
      continue;
    }
    const to = unit(t, true);
    if (!to) continue;
    const amount = paid * to.factor;
    if (!symbol) {
      const id = `interest:${date}:${to.currency}`;
      const row = interests.get(id) ?? { externalId: id, date, amount: 0, currency: to.currency };
      row.amount += amount;
      interests.set(id, row);
      continue;
    }
    const instrument = instrumentOf(t);
    const id = `dividend:${instrument}:${date}:${to.currency}`;
    const row = dividends.get(id) ?? {
      externalId: id, instrument, ticker: tickerOf(t), date, amount: 0, gross: 0, withholding: 0, currency: to.currency,
    };
    if (isTax) row.withholding -= amount;
    else row.gross += amount;
    row.amount = row.gross - row.withholding;
    dividends.set(id, row);
  }

  // Splits are left to the split adjustment every portfolio goes through.
  for (const t of tags(xml, "CorporateAction")) {
    if (!/^(FS|RS|SD)$/i.test(attr(t, "type") ?? "")) corporate.add(attr(t, "symbol") ?? "?");
  }

  const notices: ActivityNotice[] = [];
  const add = (code: ActivityNotice["code"], set: Set<string>) =>
    set.size > 0 && notices.push({ code, list: [...set].slice(0, 20).join(", ") });
  add("unsupported", unsupported);
  add("corporateActions", corporate);
  add("unreadable", unreadable);
  add("currency", currencies);

  return {
    account: statement.accountId,
    trades,
    dividends: [...dividends.values()].filter((d) => d.gross !== 0 || d.withholding !== 0),
    interests: [...interests.values()],
    notices,
    positions: hasSection(xml, "OpenPositions")
      ? statement.positions
          .filter((p) => SHARES.has(p.assetCategory ?? "STK"))
          .map((p) => ({ instrument: p.conid || p.symbol, ticker: toYahooTicker(p), shares: p.quantity }))
      : null,
    missing: [
      ...(hasSection(xml, "Trades") ? [] : ["Trades"]),
      ...(hasSection(xml, "CashTransactions") ? [] : ["Cash Transactions"]),
    ],
  };
}
