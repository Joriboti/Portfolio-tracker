// Reads tables that are NOT in TrimmTrack's own template: the exports with
// English column names a US broker produces. Columns are found by name, in any
// order, and lines above the header are skipped. Three shapes are understood:
//
//   trades   — one row per buy or sell (date, action, symbol, quantity, price…)
//   holdings — one row per open position, with what was paid for it
//   lots     — one row per closed lot (date acquired, date sold, proceeds, cost)
//
// The template (Catalan / Spanish / English, fixed column order) stays in
// excel-parser.ts. When this file can't tell what was paid it says so rather
// than take today's price for the purchase price.

import type { Transaction } from "./excel-parser";
import { SUPPORTED_CURRENCIES } from "./currency";
import { SUB_UNITS } from "./money";

export type ImportNotice = {
  code:
    | "noCost" // a holdings list without purchase prices
    | "skippedRows" // dividends, cash movements, fees…
    | "unsupportedTrades" // options and short sales
    | "corporateActions" // splits, transfers: share counts may be off
    | "unreadableRows" // buys/sells with a missing date, quantity or price
    | "missingPurchases" // sells whose purchase is not in the file
    | "unsupportedCurrency"
    | "unknownIsin" // no ticker found for a security named by ISIN
    | "ambiguousDates"; // every date fits both month/day and day/month
  count?: number;
  list?: string;
};

export type BrokerTable = {
  transactions: Transaction[];
  notices: ImportNotice[];
  excluded: { ticker: string; row: number; color: string }[];
  /** False when nothing in the table says which currency it is in. */
  currencyKnown: boolean;
};

// ---------------------------------------------------------------------------
// CSV

/** Text files only: zip (xlsx/ods) and OLE2 (xls) start with binary magic. */
export function decodeText(buffer: ArrayBuffer): string | null {
  const b = new Uint8Array(buffer);
  if (b.length < 2) return null;
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  if (b.subarray(0, 4096).includes(0)) return null;
  if ((b[0] === 0x50 && b[1] === 0x4b) || (b[0] === 0xd0 && b[1] === 0xcf)) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    text = new TextDecoder("windows-1252").decode(b);
  }
  // Some ".xls" files are really HTML or XML; SheetJS reads those itself.
  return /^\s*</.test(text) || text.startsWith("{\\rtf") ? null : text;
}

function splitCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (c === delimiter) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Cells stay text: "$1,234.56" and "03/04/2024" are interpreted later. */
export function parseCsv(text: string): (string | null)[][] {
  const clean = text.replace(/^\uFEFF/, "");
  // The right delimiter is the one that yields the most cells in wide rows.
  let best: string[][] = [];
  let bestScore = -1;
  for (const d of [",", ";", "\t", "|"]) {
    const rows = splitCsv(clean, d);
    const score = rows.slice(0, 60).reduce((s, r) => s + (r.length >= 3 ? r.length : 0), 0);
    if (score > bestScore) {
      best = rows;
      bestScore = score;
    }
  }
  return best.map((r) => r.map((c) => c.trim() || null));
}

// ---------------------------------------------------------------------------
// Numbers and dates

/** "$1,234.56", "(1,234.56)", "-$5", "1.234,56 €" → number; null if not one. */
export function parseAmount(v: unknown, decimalComma = false): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  let s = v
    .replace(/[\u2212\u2013]/g, "-")
    .replace(/[\s\u00a0'’]/g, "")
    .replace(/^([-+(]*)(?:[A-Za-z]{1,3}\$|[A-Za-z]{3}|[$€£])/, "$1")
    .replace(/(?:[A-Za-z]{3}|[$€£])(\)?-?)$/, "$1");
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).replace(/^[$€£]/, "");
  }
  if (/^-|-$/.test(s)) {
    negative = true;
    s = s.replace(/^-|-$/, "");
  }
  s = s.replace(/^\+/, "");
  if (!/^[\d.,]*\d[\d.,]*$/.test(s)) return null;
  const comma = s.lastIndexOf(",");
  const dot = s.lastIndexOf(".");
  let commaIsDecimal: boolean;
  if (comma >= 0 && dot >= 0) commaIsDecimal = comma > dot;
  else if (comma >= 0) commaIsDecimal = decimalComma || !/^\d{1,3}(,\d{3})+$/.test(s);
  else commaIsDecimal = decimalComma && /^\d{1,3}(\.\d{3})+$/.test(s);
  s = commaIsDecimal ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NUMERIC_DATE = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/;

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += y < 70 ? 2000 : 1900;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d || y < 1950 || y > 2100) return null;
  return t.toISOString().slice(0, 10);
}

export function parseDate(v: unknown, dayFirst: boolean): string | null {
  if (v instanceof Date) {
    // SheetJS builds these in local time; keep the spreadsheet's calendar day.
    return Number.isNaN(v.getTime()) ? null : iso(v.getFullYear(), v.getMonth() + 1, v.getDate());
  }
  if (typeof v === "number") {
    if (v < 18264 || v > 73415) return null; // Excel serials, 1950–2100
    return new Date((Math.floor(v) - 25569) * 86400000).toISOString().slice(0, 10);
  }
  if (typeof v !== "string") return null;
  const s = v.trim();
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/) ?? s.match(/^(\d{4})(\d{2})(\d{2})(?!\d)/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(NUMERIC_DATE);
  if (m) return dayFirst ? iso(+m[4], +m[3], +m[1]) : iso(+m[4], +m[1], +m[3]);
  m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (m) return iso(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s-](\d{4}|\d{2})(?!\d)/);
  if (m) return iso(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  return null;
}

/** Month/day or day/month, from the dates themselves. US order when unsure. */
function dateOrder(values: unknown[]): { dayFirst: boolean; ambiguous: boolean } {
  let numeric = false;
  let dots = false;
  for (const v of values) {
    const m = typeof v === "string" ? v.trim().match(NUMERIC_DATE) : null;
    if (!m) continue;
    if (+m[1] > 12) return { dayFirst: true, ambiguous: false };
    if (+m[3] > 12) return { dayFirst: false, ambiguous: false };
    if (m[1] !== m[3]) numeric = true;
    if (m[2] === ".") dots = true;
  }
  return { dayFirst: dots, ambiguous: numeric && !dots };
}

// ---------------------------------------------------------------------------
// Header

type Field =
  | "symbol" | "name" | "description" | "quantity" | "date" | "action" | "price"
  | "lastPrice" | "unitCost" | "totalCost" | "amount" | "fees" | "acquired" | "sold"
  | "proceeds" | "sellPrice" | "gain" | "currency";

// Whole header names, already through `headerKey`. Within a field the order is
// the preference when a table has more than one match.
const ALIASES: Record<Field, string[]> = {
  symbol: ["symbol", "ticker", "ticker symbol", "stock symbol", "security symbol", "symbol cusip", "instrument"],
  name: ["stock", "security", "company", "name", "holding", "asset"],
  description: ["description", "security description"],
  quantity: [
    "quantity", "qty", "qty quantity", "shares", "units", "share quantity", "number of shares",
    "no of shares", "shares owned", "shares held", "filled qty", "filled quantity", "quantity sold", "shares sold",
  ],
  date: [
    "trade date", "transaction date", "run date", "activity date", "execution date", "order date",
    "date", "date time", "trade date time", "executed at", "filled time", "settlement date",
  ],
  action: ["action", "transaction type", "trans code", "side", "buy sell", "activity type", "activity", "transaction", "type"],
  price: ["price", "share price", "price per share", "unit price", "execution price", "trade price", "fill price", "filled price"],
  lastPrice: [
    "last price", "current price", "market price", "closing price", "close price", "last", "latest price",
    "market value", "current value", "total value", "mkt val market value", "mkt val", "value",
  ],
  unitCost: [
    "average cost basis", "average cost", "avg cost", "avg cost basis", "cost share", "cost per share",
    "cost basis per share", "cost basis share", "unit cost", "purchase price", "buy price", "price paid",
    "average price paid", "average purchase price", "average buy price", "average price", "avg price",
  ],
  totalCost: [
    "cost basis total", "total cost basis", "cost basis", "total cost", "cost basis cb", "adjusted cost basis",
    "purchase value", "buy value", "amount invested", "book value", "book cost",
  ],
  amount: ["net amount", "amount", "total amount", "total", "principal amount"],
  fees: ["fees comm", "commission fees", "fees and commissions", "commission", "commissions", "fees", "fee"],
  acquired: ["date acquired", "acquired date", "acquired", "purchase date", "date purchased", "buy date", "open date", "opened date", "acquisition date"],
  sold: ["date sold", "sold date", "sale date", "sell date", "closed date", "close date", "date closed", "date of sale"],
  proceeds: ["proceeds", "total proceeds", "sales proceeds", "sale proceeds", "net proceeds", "sell value"],
  sellPrice: ["sell price", "sale price", "proceeds per share", "sold price"],
  gain: ["gain loss", "realized gain loss", "total gain loss", "net gain loss", "realized gain", "gain", "realized p l", "p l"],
  currency: ["currency", "currency code", "ccy", "trade currency", "price currency"],
};

/** "Cost Basis Total ($)" → "cost basis total"; "Gain/Loss" → "gain loss". */
function headerKey(v: unknown): string {
  if (typeof v !== "string") return "";
  return v
    .toLowerCase()
    .replace(/%/g, " pct ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/ (usd|eur|gbp|chf)$/, "");
}

type Layout = "trades" | "holdings" | "lots" | "noCost";
type Header = { row: number; layout: Layout; cols: Partial<Record<Field, number>>; keys: string[] };

function readHeader(row: unknown[], index: number, signedQuantity: (col: number) => boolean): Header | null {
  const keys = row.map(headerKey);
  const cols: Header["cols"] = {};
  for (const field of Object.keys(ALIASES) as Field[]) {
    for (const alias of ALIASES[field]) {
      const at = keys.indexOf(alias);
      if (at >= 0) {
        cols[field] = at;
        break;
      }
    }
  }
  const has = (f: Field) => cols[f] != null;
  if ((!has("symbol") && !has("name")) || !has("quantity")) return null;
  const cost = has("unitCost") || has("totalCost");
  let layout: Layout;
  if (has("sold") && (has("proceeds") || has("sellPrice")) && cost) layout = "lots";
  else if (
    has("date") &&
    (has("price") || has("amount") || has("unitCost")) &&
    (has("action") || !cost || signedQuantity(cols.quantity!))
  )
    layout = "trades";
  else if (cost) layout = "holdings";
  else if (has("price") && !has("lastPrice")) {
    // "Symbol, Shares, Price": a hand-made list, where price is what was paid.
    // With a current price or a market value next to it, it is not.
    cols.unitCost = cols.price;
    layout = "holdings";
  } else if (has("price") || has("lastPrice")) layout = "noCost";
  else return null;
  return { row: index, layout, cols, keys };
}

/**
 * TrimmTrack's own buy/sell template translated to English also has columns
 * this file knows, but there "Shares" appears twice and position decides.
 */
function isTemplate(keys: string[]): boolean {
  return keys.filter((k) => ALIASES.quantity.includes(k)).length > 1;
}

// ---------------------------------------------------------------------------
// Currency

function currencyInText(s: string): string | null {
  const dollar = s.match(/(?:^|[^A-Za-z])(US|CA|C|A|AU|HK|S|NZ)?\$/);
  if (dollar) return !dollar[1] || dollar[1] === "US" ? "USD" : `${dollar[1]}$`;
  if (s.includes("€")) return "EUR";
  if (s.includes("£")) return "GBP";
  return null;
}

/** "[$$-409]#,##0.00" and '"$"#,##0.00' → USD. */
function currencyInFormat(z: string): string | null {
  const s = z.replace(/\[\$([^\]-]*)(?:-[^\]]*)?\]/g, "$1").replace(/["\\]/g, "");
  return currencyInText(s) ?? s.match(/\b(USD|EUR|GBP|CHF)\b/)?.[1] ?? null;
}

const MONEY_FIELDS: Field[] = ["price", "unitCost", "totalCost", "amount", "proceeds", "sellPrice", "fees"];

// ---------------------------------------------------------------------------
// Rows

type Kind = "buy" | "sell" | "option" | "corporate" | "other";

function classify(action: string, symbol: string, description: string): Kind {
  const a = action.toLowerCase().replace(/[^a-z]+/g, " ").trim();
  // Options and shorts first: they also say "buy" and "sell".
  if (
    /\b(to open|to close|opening transaction|closing transaction|to cover|sell short|sold short|short sale)\b/.test(a) ||
    /^(bto|sto|btc|stc|oexp|oasgn|oexcs|expired|assigned|exercised?)\b/.test(a) ||
    /^-|\d{6}[CP]\d|\s\d{1,2}\/\d{1,2}\/\d{2,4}\s/.test(symbol) ||
    /^(call|put)\b|\b(call|put)\s+\$?\d|\$\d[\d.]*\s+(call|put)\b/i.test(description)
  )
    return "option";
  if (/core account/.test(a)) return "other"; // Fidelity's cash sweep
  if (/^(you |market |limit |stop )*(buy|bought|purchased?|b)\b/.test(a)) return "buy";
  if (/^(you |market |limit |stop )*(sell|sold|sale|s)\b/.test(a)) return "sell";
  if (/reinvest/.test(a)) return "buy";
  if (
    /^(stock split|split|reverse|forward|spl|spr|merger|spin|name change|symbol change|transfer|security transfer|journal|acat|exchange|conversion|distribution)/.test(a)
  )
    return "corporate";
  return "other";
}

/** Yahoo writes share classes with a dash: BRK.B and BRK/B → BRK-B. */
function cleanSymbol(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/^(NASDAQ|NYSE|NYSEARCA|AMEX|BATS):\s*/, "")
    .replace(/^([A-Z]{1,5})[./ ]([AB])$/, "$1-$2");
}

const EMPTY = {
  shares: 0, buyPrice: null, buyValue: null, buyDate: null, sellShares: null,
  sellPrice: null, sellValue: null, sellDate: null, result: null,
};

/**
 * What a trade really moved, fees included. The broker's own total wins when it
 * agrees with quantity × price, because the printed price is often rounded.
 */
function netValue(gross: number | null, amount: number | null, fees: number, side: 1 | -1): number | null {
  if (gross == null) return amount;
  const withFees = gross + side * fees;
  if (amount == null || amount === 0) return withFees;
  if (fees > 0 && Math.abs(amount - gross) < 0.005) return withFees; // total before fees
  return Math.abs(amount - withFees) <= Math.max(0.05, gross * 0.02) ? amount : withFees;
}

export function readBrokerTable(
  matrix: unknown[][],
  opts: {
    portfolio: string;
    /** Used when the file does not say its currency. */
    fallbackCurrency: string;
    formatAt?: (row: number, col: number) => string | null;
    fillAt?: (row: number, col: number) => string | null;
  },
): BrokerTable | null {
  let header: Header | null = null;
  for (let i = 0; i < Math.min(matrix.length, 40) && !header; i++) {
    const row = matrix[i] ?? [];
    if (row.length < 3) continue;
    header = readHeader(row, i, (c) =>
      matrix.slice(i + 1).some((r) => (parseAmount(r?.[c]) ?? 0) < 0),
    );
  }
  if (!header || isTemplate(header.keys)) return null;
  const { cols, layout } = header;
  const notices: ImportNotice[] = [];
  const excluded: BrokerTable["excluded"] = [];
  if (layout === "noCost") {
    return { transactions: [], notices: [{ code: "noCost" }], excluded, currencyKnown: false };
  }

  const body = matrix.map((cells, row) => ({ cells: cells ?? [], row })).slice(header.row + 1);
  const moneyCols = MONEY_FIELDS.map((f) => cols[f]).filter((c): c is number => c != null);

  // Decimal comma or point, judged on every number in the table at once.
  const numberTexts = body.flatMap(({ cells }) =>
    [...moneyCols, cols.quantity!].map((c) => cells[c]).filter((v): v is string => typeof v === "string"),
  );
  const decimalComma =
    numberTexts.some((s) => /,\d{1,2}\D*$/.test(s)) && !numberTexts.some((s) => /\.\d{1,2}\D*$/.test(s));

  const dateCols = [cols.date, cols.acquired, cols.sold].filter((c): c is number => c != null);
  const { dayFirst, ambiguous } = dateOrder(body.flatMap(({ cells }) => dateCols.map((c) => cells[c])));
  if (ambiguous) notices.push({ code: "ambiguousDates" });

  // Currency of the whole table: header, then cell text, then number formats.
  let tableCurrency: string | null = null;
  const headerCells = matrix[header.row];
  for (const c of moneyCols) {
    const h = String(headerCells[c] ?? "");
    tableCurrency ??= currencyInText(h) ?? h.match(/\b(USD|EUR|GBP|CHF)\b/)?.[1] ?? null;
  }
  for (const { cells, row } of body) {
    if (tableCurrency) break;
    for (const c of moneyCols) {
      const v = cells[c];
      if (typeof v === "string") tableCurrency ??= currencyInText(v);
      else if (typeof v === "number") tableCurrency ??= currencyInFormat(opts.formatAt?.(row, c) ?? "");
    }
  }

  const symbolCol = cols.symbol ?? cols.name!;
  const symbolOf = (cells: unknown[]): string | null => {
    const v = cells[symbolCol];
    if (typeof v !== "string") return null;
    const s = v.trim();
    if (!s || /^(sub)?totals?\b|^(account|grand) total/i.test(s) || /\*\*$/.test(s)) return null;
    return s;
  };

  // Same convention as the template: a coloured ticker cell opts the row out,
  // unless colour is just how the sheet is styled.
  const dataRows = body.filter(({ cells }) => symbolOf(cells));
  const filled = dataRows.filter(({ row }) => opts.fillAt?.(row, symbolCol)).length;
  const honorFills = filled > 0 && filled / dataRows.length < 0.34;

  const transactions: Transaction[] = [];
  const options = new Set<string>();
  const corporate = new Set<string>();
  const currencies = new Set<string>();
  const unreadable: number[] = [];
  let other = 0;
  let missingCurrency = false;

  for (const { cells, row } of dataRows) {
    const raw = symbolOf(cells)!;
    const num = (f: Field) => (cols[f] == null ? null : parseAmount(cells[cols[f]!], decimalComma));
    const text = (f: Field) => (cols[f] == null ? "" : String(cells[cols[f]!] ?? "").trim());
    const date = (f: Field) => (cols[f] == null ? null : parseDate(cells[cols[f]!], dayFirst));
    const quantity = num("quantity");

    let kind: Kind = quantity != null && quantity < 0 ? "sell" : "buy";
    if (layout === "trades" && cols.action != null) {
      kind = classify(text("action"), raw, text("description"));
    } else if (classify("", raw, text("description")) === "option") {
      kind = "option";
    }
    if (kind === "option") {
      options.add(raw);
      continue;
    }
    if (kind === "corporate" && quantity) {
      corporate.add(cleanSymbol(raw));
      continue;
    }
    // A dividend "reinvested" without shares is the cash leg, not a purchase.
    if (kind === "other" || kind === "corporate" || (!quantity && /reinvest/i.test(text("action")))) {
      other++;
      continue;
    }

    const fill = honorFills ? opts.fillAt?.(row, symbolCol) : null;
    if (fill) {
      excluded.push({ ticker: cleanSymbol(raw), row: row + 1, color: fill });
      continue;
    }

    // Currency of this row. Pence and other sub-units become the major unit.
    let currency = tableCurrency;
    let divisor = 1;
    const code = text("currency");
    if (code) {
      const sub = SUB_UNITS[code];
      currency = sub ? sub.major : (currencyInText(code) ?? code.toUpperCase());
      divisor = sub?.divisor ?? 1;
    }
    if (!currency) missingCurrency = true;
    currency ??= opts.fallbackCurrency;
    if (!(SUPPORTED_CURRENCIES as string[]).includes(currency)) {
      currencies.add(currency);
      continue;
    }
    const money = (f: Field) => {
      const n = num(f);
      return n == null ? null : Math.abs(n) / divisor;
    };
    const base = { ...EMPTY, ticker: cleanSymbol(raw), portfolio: opts.portfolio, currency };
    const qty = quantity == null ? 0 : Math.abs(quantity);

    if (layout === "trades") {
      const when = date("date");
      const price = money("price") ?? money("unitCost");
      const side = kind === "buy" ? 1 : -1;
      const value = netValue(price == null ? null : price * qty, money("amount"), money("fees") ?? 0, side);
      if (!when || !qty || value == null) {
        unreadable.push(row + 1);
        continue;
      }
      const unit = price ?? value / qty;
      const fee = money("fees");
      transactions.push(
        kind === "buy"
          ? { ...base, shares: qty, buyPrice: unit, buyValue: value, buyDate: when, ...(fee != null && { buyFees: fee }) }
          : { ...base, sellShares: qty, sellPrice: unit, sellValue: value, sellDate: when, ...(fee != null && { sellFees: fee }) },
      );
      continue;
    }

    // Holdings and lots: what was paid, per share and in total.
    const total = money("totalCost") ?? (money("unitCost") != null ? money("unitCost")! * qty : null);
    if (total == null && quantity == null) continue; // cash lines, section titles
    if (!qty || total == null || (layout === "holdings" && quantity! < 0)) {
      unreadable.push(row + 1);
      continue;
    }
    const buy = { shares: qty, buyPrice: total / qty, buyValue: total, buyDate: date("acquired") ?? (cols.acquired == null ? date("date") : null) };
    const soldText = text("sold");
    if (layout === "holdings" || !soldText) {
      transactions.push({ ...base, ...buy });
      continue;
    }
    const soldOn = date("sold");
    const proceeds = money("proceeds") ?? (money("sellPrice") != null ? money("sellPrice")! * qty : null);
    if (!soldOn || proceeds == null) {
      unreadable.push(row + 1);
      continue;
    }
    // The broker's own gain wins (it knows about wash sales); keep its sign.
    const gain = num("gain");
    transactions.push({
      ...base,
      ...buy,
      sellShares: qty,
      sellPrice: proceeds / qty,
      sellValue: proceeds,
      sellDate: soldOn,
      result: gain != null ? gain / divisor : proceeds - total,
    });
  }

  if (options.size > 0) notices.push({ code: "unsupportedTrades", count: options.size, list: [...options].join(", ") });
  if (corporate.size > 0) notices.push({ code: "corporateActions", list: [...corporate].join(", ") });
  if (currencies.size > 0) notices.push({ code: "unsupportedCurrency", list: [...currencies].join(", ") });
  if (unreadable.length > 0) notices.push({ code: "unreadableRows", count: unreadable.length, list: unreadable.slice(0, 10).join(", ") });
  if (other > 0) notices.push({ code: "skippedRows", count: other });
  return { transactions, notices, excluded, currencyKnown: !missingCurrency };
}

// ---------------------------------------------------------------------------
// After reading

const when = (t: Transaction) => t.buyDate ?? t.sellDate ?? "";

/**
 * Broker histories list the gain of a sale nowhere: work it out first in, first
 * out from the purchases in the same file. A sale whose purchase is missing
 * keeps `result: null` and its ticker is returned, so the page can say so.
 * Rows come back oldest first, with identical fills of one order added together
 * (dedupeTransactions would otherwise take the second one for a repeated row).
 */
export function settleSales(txns: Transaction[]): { transactions: Transaction[]; missing: string[] } {
  const ordered = [...txns].sort(
    (a, b) => when(a).localeCompare(when(b)) || Number(a.shares === 0) - Number(b.shares === 0),
  );
  const lots = new Map<string, { shares: number; cost: number }[]>();
  const missing = new Set<string>();
  const settled = ordered.map((t) => {
    const key = `${t.ticker}|${t.currency}`;
    if (t.sellShares == null) {
      if (!lots.has(key)) lots.set(key, []);
      lots.get(key)!.push({ shares: t.shares, cost: t.buyValue ?? 0 });
      return t;
    }
    if (t.shares > 0 || t.result != null) return t; // a closed lot carries its own cost
    let left = t.sellShares;
    let cost = 0;
    const queue = lots.get(key) ?? [];
    while (left > 1e-9 && queue.length > 0) {
      const lot = queue[0];
      const used = Math.min(left, lot.shares);
      const part = lot.cost * (used / lot.shares);
      cost += part;
      left -= used;
      lot.shares -= used;
      lot.cost -= part;
      if (lot.shares <= 1e-9) queue.shift();
    }
    if (left > 1e-6) {
      missing.add(t.ticker);
      return t;
    }
    return { ...t, result: (t.sellValue ?? 0) - cost };
  });

  const merged = new Map<string, Transaction>();
  const add = (a: number | null, b: number | null) => (a == null || b == null ? null : a + b);
  for (const t of settled) {
    const key = [t.ticker, t.currency, t.portfolio, t.buyPrice, t.buyDate, t.sellPrice, t.sellDate].join("|");
    const prev = merged.get(key);
    merged.set(
      key,
      prev
        ? {
            ...prev,
            shares: prev.shares + t.shares,
            buyValue: add(prev.buyValue, t.buyValue),
            sellShares: add(prev.sellShares, t.sellShares),
            sellValue: add(prev.sellValue, t.sellValue),
            result: add(prev.result, t.result),
            buyFees: add(prev.buyFees ?? null, t.buyFees ?? null),
            sellFees: add(prev.sellFees ?? null, t.sellFees ?? null),
          }
        : t,
    );
  }
  return { transactions: [...merged.values()], missing: [...missing] };
}
