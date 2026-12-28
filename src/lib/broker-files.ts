// Exports of brokers whose files the generic reader (broker-import.ts) can't
// take as they are: they name securities by ISIN, keep dividends in the same
// list as the trades, or repeat a column name for its currency. Each one is
// recognised by its own header, whatever the file is called.
//
// What was paid is always the money that left the account, fees included, in the
// account's currency when the file states it: that is the exchange rate really
// charged. What a file doesn't say stays null, never zero.

import type { Dividend, Interest, Transaction } from "./excel-parser";
import { parseAmount, parseDate, type ImportNotice } from "./broker-import";
import { SUPPORTED_CURRENCIES } from "./currency";
import { SUB_UNITS } from "./money";

export type BrokerFileId = "trading212" | "traderepublic" | "revolut" | "degiro";

/** What the file says about a security it names by ISIN. */
export type IsinHint = { name: string | null; symbol: string | null; currency: string | null };

export type BrokerFile = {
  broker: BrokerFileId;
  /** `ticker` holds the ISIN where the file gives one; see resolveIsins. */
  transactions: Transaction[];
  dividends: Dividend[];
  interests: Interest[];
  notices: ImportNotice[];
  isins: Record<string, IsinHint>;
};

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;

const text = (v: unknown): string => (v == null ? "" : String(v).trim());
const headerText = (v: unknown): string => text(v).toLowerCase().replace(/\s+/g, " ");

/** Collects rows and what had to be left out, the same way for every broker. */
class Collector {
  transactions: Transaction[] = [];
  dividends: Dividend[] = [];
  interests: Interest[] = [];
  isins: Record<string, IsinHint> = {};
  private other = 0;
  private corporate = new Set<string>();
  private unsupported = new Set<string>();
  private currencies = new Set<string>();
  private unreadable: number[] = [];

  constructor(private broker: BrokerFileId, private portfolio: string) {}

  skip() {
    this.other++;
  }
  corporateAction(name: string) {
    this.corporate.add(name);
  }
  unsupportedTrade(name: string) {
    this.unsupported.add(name);
  }
  cannotRead(row: number) {
    this.unreadable.push(row + 1);
  }

  /** The major unit and its divisor, or null when the app can't hold it. */
  money(code: string): { currency: string; divisor: number } | null {
    const sub = SUB_UNITS[code];
    const currency = sub?.major ?? code.toUpperCase();
    if ((SUPPORTED_CURRENCIES as string[]).includes(currency)) return { currency, divisor: sub?.divisor ?? 1 };
    this.currencies.add(currency || "?");
    return null;
  }

  security(isin: string, hint: IsinHint): string {
    const crypto = isin.match(/^XF000([A-Z]{2,5})\d+$/); // Trade Republic's own codes
    if (crypto) return crypto[1];
    if (!ISIN.test(isin)) return hint.symbol ?? isin;
    this.isins[isin] ??= hint;
    return isin;
  }

  trade(t: {
    side: "buy" | "sell";
    ticker: string;
    date: string;
    shares: number;
    /** Money in or out of the account, fees included. */
    value: number;
    fees: number | null;
    currency: string;
  }) {
    const buy = t.side === "buy";
    this.transactions.push({
      ticker: t.ticker,
      shares: buy ? t.shares : 0,
      buyPrice: buy ? t.value / t.shares : null,
      buyValue: buy ? t.value : null,
      buyDate: buy ? t.date : null,
      sellShares: buy ? null : t.shares,
      sellPrice: buy ? null : t.value / t.shares,
      sellValue: buy ? null : t.value,
      sellDate: buy ? null : t.date,
      result: null,
      portfolio: this.portfolio,
      currency: t.currency,
      buyFees: buy ? t.fees : null,
      sellFees: buy ? null : t.fees,
    });
  }

  done(): BrokerFile {
    const notices: ImportNotice[] = [];
    const list = (s: Set<string>) => [...s].join(", ");
    if (this.unsupported.size) notices.push({ code: "unsupportedTrades", count: this.unsupported.size, list: list(this.unsupported) });
    if (this.corporate.size) notices.push({ code: "corporateActions", list: list(this.corporate) });
    if (this.currencies.size) notices.push({ code: "unsupportedCurrency", list: list(this.currencies) });
    if (this.unreadable.length) {
      notices.push({ code: "unreadableRows", count: this.unreadable.length, list: this.unreadable.slice(0, 10).join(", ") });
    }
    if (this.other) notices.push({ code: "skippedRows", count: this.other });
    const { broker, transactions, dividends, interests, isins } = this;
    return { broker, transactions, dividends, interests, isins, notices };
  }
}

type Reader = (rows: { cells: unknown[]; row: number }[], header: unknown[], out: Collector) => void;

/** Cells of a row by header name. */
function byName(header: unknown[]) {
  const at = new Map<string, number>();
  header.forEach((h, i) => {
    const key = headerText(h);
    if (key && !at.has(key)) at.set(key, i);
  });
  return {
    names: [...at.keys()],
    get: (cells: unknown[], ...names: string[]): unknown => {
      for (const n of names) {
        const i = at.get(n);
        if (i != null) return cells[i];
      }
      return null;
    },
  };
}

const abs = (n: number | null) => (n == null ? null : Math.abs(n));

// --- Trading 212 -------------------------------------------------------------
// "Total" is what the account paid or received, fees included, in its currency.

const trading212: Reader = (rows, header, out) => {
  const { names, get } = byName(header);
  const feeColumns = names.filter(
    (n) => /\b(fee|tax|duty|levy)\b/.test(n) && !n.startsWith("currency (") && n !== "withholding tax",
  );
  for (const { cells, row } of rows) {
    const action = text(get(cells, "action")).toLowerCase();
    if (!action) continue;
    const isin = text(get(cells, "isin")).toUpperCase();
    const symbol = text(get(cells, "ticker")) || null;
    const name = text(get(cells, "name")) || null;
    const date = parseDate(get(cells, "time", "time (utc)"), true);
    const total = parseAmount(get(cells, "total"));
    const totalCurrency = text(get(cells, "currency (total)")) || accountCurrency(names);
    const trade = /^(market|limit|stop|stop limit) (buy|sell)\b/.exec(action);
    const income = action.startsWith("dividend") ? "dividend" : /interest/.test(action) ? "interest" : null;

    if (!trade && !income) {
      if (/split|spin|merger|acquisition|distribution|rights|transfer/.test(action) && (isin || symbol)) {
        out.corporateAction(symbol ?? isin);
      } else out.skip();
      continue;
    }
    const total212 = total ?? parseAmount(get(cells, ...names.filter((n) => /^total \(/.test(n))));
    if (!date || total212 == null) {
      out.cannotRead(row);
      continue;
    }
    const unit = out.money(totalCurrency);
    if (!unit) continue;
    const amount = total212 / unit.divisor;
    if (income === "interest") {
      out.interests.push({ date, amount, currency: unit.currency });
      continue;
    }
    const ticker = out.security(isin, { name, symbol, currency: text(get(cells, "currency (price / share)")) || null });
    if (income === "dividend") {
      // The tax is in the share's currency. Without the rate of the day it can
      // only be stated when that is the account's currency too.
      const withheld = parseAmount(get(cells, "withholding tax"));
      const same = text(get(cells, "currency (withholding tax)")) === totalCurrency;
      const withholding = withheld == null ? null : withheld === 0 ? 0 : same ? Math.abs(withheld) / unit.divisor : null;
      out.dividends.push({
        ticker, date, amount, currency: unit.currency,
        withholding, gross: withholding == null ? null : amount + withholding,
      });
      continue;
    }
    const shares = abs(parseAmount(get(cells, "no. of shares")));
    if (!shares) {
      out.cannotRead(row);
      continue;
    }
    let fees: number | null = feeColumns.length ? 0 : null;
    for (const f of feeColumns) {
      const fee = parseAmount(get(cells, f));
      if (!fee) continue;
      const code = text(get(cells, `currency (${f})`)) || totalCurrency;
      fees = fees == null || code !== totalCurrency ? null : fees + Math.abs(fee) / unit.divisor;
    }
    out.trade({ side: trade![2] as "buy" | "sell", ticker, date, shares, value: Math.abs(amount), fees, currency: unit.currency });
  }
};

/** Older files write it in the header: "Total (EUR)". */
function accountCurrency(names: string[]): string {
  return names.map((n) => /^total \(([a-z]{3})\)$/.exec(n)?.[1]).find(Boolean)?.toUpperCase() ?? "";
}

// --- Trade Republic ----------------------------------------------------------
// Money in is positive and money out negative, in amount, fee and tax alike.

const tradeRepublic: Reader = (rows, header, out) => {
  const { get } = byName(header);
  for (const { cells, row } of rows) {
    const category = text(get(cells, "category")).toUpperCase();
    const type = text(get(cells, "type")).toUpperCase();
    if (!category && !type) continue;
    const asset = text(get(cells, "asset_class")).toUpperCase();
    const code = text(get(cells, "symbol")).toUpperCase();
    const name = text(get(cells, "name")) || null;
    const date = parseDate(get(cells, "date") ?? get(cells, "datetime"), true);
    const amount = parseAmount(get(cells, "amount"));
    const fee = parseAmount(get(cells, "fee"));
    const tax = parseAmount(get(cells, "tax"));

    if (category === "CORPORATE_ACTION" || category === "DELIVERY") {
      out.corporateAction(name ?? code);
      continue;
    }
    const side = type === "BUY" || type === "SELL" ? type : null;
    const dividend = /^(DIVIDEND|DISTRIBUTION)$/.test(type);
    const interest = /^INTEREST/.test(type);
    if (!side && !dividend && !interest) {
      out.skip();
      continue;
    }
    if (side && /DERIVATIVE|BOND|WARRANT/.test(asset)) {
      out.unsupportedTrade(name ?? code);
      continue;
    }
    if (!date || amount == null) {
      out.cannotRead(row);
      continue;
    }
    const unit = out.money(text(get(cells, "currency")) || "EUR");
    if (!unit) continue;
    const { currency } = unit;
    if (interest) {
      out.interests.push({ date, amount: amount + (tax ?? 0), currency });
      continue;
    }
    const ticker = out.security(code, { name, symbol: null, currency });
    if (dividend) {
      // Tax the broker did not write down may still have been taken abroad.
      const withholding = tax ? -tax : null;
      out.dividends.push({
        ticker, date, currency,
        amount: amount + (tax ?? 0) + (fee ?? 0),
        withholding, gross: withholding == null ? null : amount,
      });
      continue;
    }
    const shares = abs(parseAmount(get(cells, "shares")));
    if (!shares) {
      out.cannotRead(row);
      continue;
    }
    // A tax on buying (France, Italy, Spain) is part of the cost. Tax taken
    // from a sale is a payment on account, not a lower price.
    const value = Math.abs(amount + (fee ?? 0) + (side === "BUY" ? (tax ?? 0) : 0));
    out.trade({ side: side === "BUY" ? "buy" : "sell", ticker, date, shares, value, fees: abs(fee), currency });
  }
};

// --- Revolut -----------------------------------------------------------------

const revolut: Reader = (rows, header, out) => {
  const { get } = byName(header);
  for (const { cells, row } of rows) {
    const type = text(get(cells, "type")).toUpperCase();
    if (!type) continue;
    const ticker = text(get(cells, "ticker")).toUpperCase().replace(/^([A-Z]{1,5})[./ ]([AB])$/, "$1-$2");
    const side = /^(BUY|SELL)\b/.exec(type)?.[1];
    const dividend = /^DIVIDEND\b/.test(type);
    if (!side && !dividend) {
      if (ticker && /SPLIT|MERGER|SPIN|TRANSFER|CLOSURE|CHANGE/.test(type)) out.corporateAction(ticker);
      else out.skip();
      continue;
    }
    const date = parseDate(get(cells, "date"), true);
    const total = parseAmount(get(cells, "total amount"));
    if (!date || !ticker || total == null) {
      out.cannotRead(row);
      continue;
    }
    const unit = out.money(text(get(cells, "currency")));
    if (!unit) continue;
    if (dividend) {
      out.dividends.push({ ticker, date, amount: total / unit.divisor, currency: unit.currency, gross: null, withholding: null });
      continue;
    }
    const shares = abs(parseAmount(get(cells, "quantity")));
    if (!shares) {
      out.cannotRead(row);
      continue;
    }
    out.trade({
      side: side === "BUY" ? "buy" : "sell", ticker, date, shares,
      value: Math.abs(total) / unit.divisor, fees: null, currency: unit.currency,
    });
  }
};

// --- DEGIRO ------------------------------------------------------------------
// The header comes in the user's language and leaves the currency columns
// without a name, so columns are found by meaning and the currency next to them.

const DEGIRO = {
  quantity: /^(quantity|número|numero|nombre|aantal|anzahl|quantit[àé]|quantidade|cantidad|liczba|antal|počet)\b/,
  fees: /(fee|cost|coste|cust|kosten|gebühr|frais|commission|comisi|spese)/,
  total: /^(total|totaal|gesamt|totale|montant n[ée]gocié|suma)\b/,
  order: /(order|orden|ordre|ordine|ordem)/,
};

const degiro: Reader = (rows, header, out) => {
  const keys = header.map(headerText);
  const find = (re: RegExp, from = 4) => keys.findIndex((k, i) => i >= from && re.test(k));
  const quantityAt = find(DEGIRO.quantity);
  const totalAt = find(DEGIRO.total);
  const orderAt = find(DEGIRO.order);
  const feeAts = keys.flatMap((k, i) => (i > quantityAt && i !== totalAt && i !== orderAt && DEGIRO.fees.test(k) ? [i] : []));
  const currencyOf = (cells: unknown[], at: number): string =>
    /\b([A-Z]{3})\s*$/.exec(text(header[at]))?.[1] ?? (keys[at + 1] === "" ? text(cells[at + 1]) : "");

  const numbers = rows.flatMap(({ cells }) => [cells[quantityAt + 1], cells[totalAt]]).filter((v) => typeof v === "string") as string[];
  const comma = numbers.some((s) => /,(\d{1,2}|\d{4,})$/.test(s)) && !numbers.some((s) => /\.(\d{1,2}|\d{4,})$/.test(s));

  for (const { cells, row } of rows) {
    const isin = text(cells[3]).toUpperCase();
    if (!isin) continue;
    const name = text(cells[2]) || null;
    // A split or a merger is written as a sale and a purchase nobody ordered.
    if (orderAt >= 0 && !text(cells[orderAt]) && !text(cells[orderAt + 1])) {
      out.corporateAction(name ?? isin);
      continue;
    }
    const date = parseDate(cells[0], true);
    const quantity = parseAmount(cells[quantityAt], comma);
    const total = parseAmount(cells[totalAt], comma);
    if (!date || !quantity || total == null) {
      out.cannotRead(row);
      continue;
    }
    const code = currencyOf(cells, totalAt);
    const unit = out.money(code);
    if (!unit) continue;
    let fees: number | null = feeAts.length ? 0 : null;
    for (const at of feeAts) {
      const fee = parseAmount(cells[at], comma);
      if (!fee) continue;
      fees = fees == null || (currencyOf(cells, at) || code) !== code ? null : fees + Math.abs(fee);
    }
    out.trade({
      side: quantity > 0 ? "buy" : "sell",
      ticker: out.security(isin, { name, symbol: null, currency: text(cells[quantityAt + 2]) || null }),
      date, shares: Math.abs(quantity), value: Math.abs(total), fees, currency: unit.currency,
    });
  }
};

// -----------------------------------------------------------------------------

function recognise(header: unknown[]): { id: BrokerFileId; read: Reader } | null {
  const keys = header.map(headerText);
  const has = (...names: string[]) => names.every((n) => keys.includes(n));
  if (has("action", "isin", "ticker", "no. of shares") && (has("time") || has("time (utc)"))) {
    return { id: "trading212", read: trading212 };
  }
  if (has("datetime", "category", "type", "asset_class", "symbol", "shares", "amount")) {
    return { id: "traderepublic", read: tradeRepublic };
  }
  if (has("date", "ticker", "type", "quantity", "price per share", "total amount", "currency")) {
    return { id: "revolut", read: revolut };
  }
  if (
    keys[3] === "isin" && keys.length >= 14 &&
    keys.slice(4).some((k) => DEGIRO.quantity.test(k)) && keys.slice(4).some((k) => DEGIRO.total.test(k))
  ) {
    return { id: "degiro", read: degiro };
  }
  return null;
}

/** Null when the table is not one of these brokers' own files. */
export function readBrokerFile(matrix: unknown[][], portfolio: string): BrokerFile | null {
  for (let i = 0; i < Math.min(matrix.length, 10); i++) {
    const broker = recognise(matrix[i] ?? []);
    if (!broker) continue;
    const out = new Collector(broker.id, portfolio);
    broker.read(matrix.map((cells, row) => ({ cells: cells ?? [], row })).slice(i + 1), matrix[i], out);
    return out.done();
  }
  return null;
}

// --- ISIN to ticker ----------------------------------------------------------

type Listing = { symbol: string; type?: string | null };

/** Yahoo suffixes of the markets that quote in a currency. */
const MARKETS: Record<string, RegExp> = {
  GBX: /\.L$/, GBP: /\.L$/, USD: /^[^.]+$/, CHF: /\.SW$/,
  EUR: /\.(DE|AS|PA|MC|MI|BR|LS|VI|HE|IR|F|SG|MU|BE|DU|HM)$/,
};

/** The listing the file most likely means, among those that share the ISIN. */
export function pickListing(hint: IsinHint, found: Listing[]): string | null {
  const usable = found.filter((f) => !ISIN.test(f.symbol.split(".")[0]));
  const score = (f: Listing) =>
    (hint.symbol && f.symbol.split(".")[0].toUpperCase() === hint.symbol.toUpperCase() ? 2 : 0) +
    (hint.currency && MARKETS[hint.currency]?.test(f.symbol) ? 1 : 0);
  let best: Listing | null = null;
  for (const f of usable) if (!best || score(f) > score(best)) best = f;
  return best?.symbol ?? null;
}

/**
 * Tickers for the rows that came with an ISIN. Only the codes of the securities
 * are looked up. One nobody knows keeps the ISIN, and its name is returned.
 */
export async function resolveIsins(
  isins: Record<string, IsinHint>,
  search: (isin: string) => Promise<Listing[]>,
): Promise<{ tickers: Record<string, string>; unknown: string[] }> {
  const tickers: Record<string, string> = {};
  const unknown: string[] = [];
  const queue = Object.keys(isins);
  const worker = async () => {
    for (let isin = queue.shift(); isin; isin = queue.shift()) {
      const found = await search(isin).catch(() => [] as Listing[]);
      const symbol = pickListing(isins[isin], found) ?? isins[isin].symbol;
      if (symbol) tickers[isin] = symbol;
      else unknown.push(isins[isin].name ?? isin);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return { tickers, unknown };
}
