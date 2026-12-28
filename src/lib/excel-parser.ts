import * as XLSX from "xlsx";
import { decodeText, parseCsv, parseDate, readBrokerTable, settleSales, type ImportNotice } from "./broker-import";
import { readBrokerFile, type IsinHint } from "./broker-files";
import { BOOK_CURRENCY } from "./money";

export type Transaction = {
  ticker: string;
  shares: number;
  buyPrice: number | null;
  buyValue: number | null;
  buyDate: string | null; // ISO yyyy-mm-dd
  sellShares: number | null;
  sellPrice: number | null;
  sellValue: number | null;
  sellDate: string | null;
  result: number | null;
  portfolio: string; // sheet origin
  /** ISO code every amount above is in. Absent = EUR, the book currency. */
  currency?: string | null;
  /**
   * What the broker charged on each leg, in `currency`. Only informative:
   * buyValue and sellValue already include it, so never take it off again.
   * Absent = the data doesn't say, which is not the same as 0.
   */
  buyFees?: number | null;
  sellFees?: number | null;
};

export type Dividend = {
  ticker: string;
  /** What was received, as the user or the broker wrote it. */
  amount: number;
  date: string | null;
  /** Before any tax was taken. Absent = the data doesn't say. */
  gross?: number | null;
  /** Tax taken before it was paid, as a positive number. Absent = unknown. */
  withholding?: number | null;
  /** ISO code of the three amounts. Absent = EUR. */
  currency?: string | null;
};

export type Interest = {
  date: string | null;
  amount: number;
  /** Absent = EUR. */
  currency?: string | null;
};

export type WealthEntry = {
  category: "stocks" | "cash";
  label: string;
  value: number;
};

export type ExcludedRow = {
  ticker: string;
  portfolio: string;
  row: number; // 1-based, so it matches the row number Excel shows
  color: string; // hex without alpha (e.g. "D0E0E3")
};

export type ParsedWorkbook = {
  transactions: Transaction[];
  dividends: Dividend[];
  interests: Interest[];
  wealth: WealthEntry[];
  warnings: string[];
  /**
   * Rows the user explicitly opted out of by giving column A a coloured
   * fill in the source spreadsheet. Surfaced on the upload preview so the
   * user can sanity-check what's being skipped.
   */
  excluded: ExcludedRow[];
  /** What the reader left out or had to assume, for the page to translate. */
  notices: ImportNotice[];
  /**
   * The currency the prices were read in. `code` is null when rows differ.
   * "assumed" means nothing in the file says it, so the page must ask.
   */
  currency: { code: string | null; source: "file" | "assumed" };
  /** Rows whose ticker is still an ISIN, for resolveIsins. */
  isins: Record<string, IsinHint>;
};

const PORTFOLIO_SHEETS = [
  "Portfolio 1 (TR)",
  "Portfolio 2 (operacions i transaccions)",
  "Portfolio 2 (operacions)",
];
const DIV_SHEET_CANDIDATES = [
  "Interessos i dividends",
  "Intereses y dividendos",
  "Interest and dividends",
  "Dividends",
  "Dividendos",
];
const WEALTH_SHEET_CANDIDATES = [
  "Patrimoni",
  "Patrimonio",
  "Wealth",
  "Net worth",
];

// Sheet-name prefixes that mark a transactions/holdings sheet, across the
// three supported languages ("Portfolio 1", "Cartera 1", "Portafolio"…).
const PORTFOLIO_SHEET_PREFIXES = ["portfolio", "portafolio", "portafoli", "cartera"];

// Excel serial date -> ISO string. Excel epoch starts 1900-01-01 (with the
// well-known 1900 leap-year bug — we use the standard 25569 offset).
export function excelSerialToISO(serial: number): string | null {
  if (!Number.isFinite(serial) || serial <= 0) return null;
  const utcDays = serial - 25569;
  const utcMs = utcDays * 86400 * 1000;
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function findSheet(
  workbook: XLSX.WorkBook,
  candidates: string[],
): { name: string; sheet: XLSX.WorkSheet } | null {
  for (const name of workbook.SheetNames) {
    const norm = name.trim().toLowerCase();
    for (const cand of candidates) {
      if (norm.startsWith(cand.toLowerCase().slice(0, 12))) {
        return { name, sheet: workbook.Sheets[name] };
      }
    }
  }
  return null;
}

function rowsToMatrix(sheet: XLSX.WorkSheet): unknown[][] {
  return XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    raw: true,
    defval: null,
  }) as unknown[][];
}

function asNumber(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v).trim().replace(/^[€$£]\s*/, "");
  // "1.234,56" / "1,234.56": the last separator is the decimal one.
  if (s.includes(",") && s.includes(".")) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "") : s.replace(/,/g, "");
  }
  const n = parseFloat(s.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

// Date columns get special treatment because `cellStyles: true` (which we
// need for the row-exclusion feature) makes `sheet_to_json` return JS
// Date objects for date-typed cells *despite* `cellDates: false`. A plain
// `asNumber(row[i])` therefore yields null and the FIFO sort sends every
// transaction to "9999-12-31", scrambling cost basis. This helper accepts
// the cell as either an Excel serial (number), a Date object (interpreted
// in local time so the spreadsheet's calendar day is preserved), or a
// pre-formatted ISO string, and always emits an ISO yyyy-mm-dd or null.
function asDateISO(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const yyyy = v.getFullYear();
    const mm = String(v.getMonth() + 1).padStart(2, "0");
    const dd = String(v.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  if (typeof v === "number") return excelSerialToISO(v);
  if (typeof v === "string") {
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    // "15/01/2024", as a CSV of the template has it: day first, unless that is
    // not a date.
    const written = parseDate(v, true) ?? parseDate(v, false);
    if (written) return written;
    if (/[/-]/.test(v)) return null;
    const n = parseFloat(v.replace(",", "."));
    if (Number.isFinite(n)) return excelSerialToISO(n);
  }
  return null;
}

function asString(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length ? s : null;
}

function asTickerString(v: unknown): string | null {
  if (v == null || v instanceof Date) return null;
  if (typeof v === "number") return null;
  const s = String(v).trim();
  if (!s.length) return null;

  const lower = s.toLowerCase();
  const NON_STOCK = [
    /^hipoteca/,
    /^plan\s/,
    /^fp\s/,
    /^cb\s/,
    /^fondo/,
    /monetari/,
    /^empleo/,
    /evoluc/,
    /patrimoni/,
    /^nens$/,
    /^cartera/,
    /^enviat$/,
    /^retirat/,
    /^transferencia$/,
    /^venda\s/,
    /^jordi/,
    /^mama$/,
    /^susi$/,
    /^mum$/,
    /bankinter\s/,
    /^bbva\s+(monetari|empleo)/,
    /^entrades\s/,
  ];
  for (const pat of NON_STOCK) {
    if (pat.test(lower)) return null;
  }

  return s;
}

// SheetJS exposes per-cell styles via `cell.s` when read with
// `cellStyles: true`. We treat any solid fill on column A as "the user
// asked to exclude this row from the portfolio." That convention is
// documented on the upload page.
type CellStyle = {
  patternType?: string;
  fgColor?: { rgb?: string };
  bgColor?: { rgb?: string };
};
type StyledCell = { v?: unknown; s?: CellStyle };

function getRowExclusionColor(
  sheet: XLSX.WorkSheet,
  rowIndex: number,
  colIndex = 0,
): string | null {
  const addr = XLSX.utils.encode_cell({ r: rowIndex, c: colIndex });
  const cell = sheet[addr] as StyledCell | undefined;
  const style = cell?.s;
  if (!style || style.patternType !== "solid") return null;
  const rgb = style.fgColor?.rgb ?? style.bgColor?.rgb;
  if (!rgb) return null;
  // Strip alpha prefix if present ("FFD0E0E3" -> "D0E0E3").
  return rgb.length === 8 ? rgb.slice(2) : rgb;
}

type SheetFormat = "moviments" | "cartera";

// Lowercase + strip diacritics so header matching is accent-insensitive.
// The header column is "Nº títols" in some spreadsheets and "Nº titols" in
// others; without this the accented "títols" fails an `includes("titol")`
// check and the whole sheet is rejected ("no recognized sheet").
function normalizeHeader(v: unknown): string {
  return String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

// Header vocabulary across Catalan / Spanish / English. Matched as substrings
// after normalizeHeader (so accents and pluralisation don't matter). Column
// ORDER is identical in every supported layout, so we only need to RECOGNISE
// the header row — the individual columns are still read positionally.
const HEADER_WORDS = {
  // Column 0: the instrument identifier (e.g. "Nom" / "Nombre" / "Ticker").
  name: [
    "nom",
    "nombre",
    "name",
    "ticker",
    "simbol",
    "symbol",
    "valor",
    "actiu",
    "activo",
    "asset",
    "empresa",
  ],
  // Shares / units held ("títols" / "títulos" / "shares" / "acciones" …).
  shares: [
    "titol",
    "titulo",
    "title",
    "accio",
    "accion",
    "share",
    "participacio",
    "participacion",
    "quantitat",
    "cantidad",
    "quantity",
    "unitats",
    "unidades",
    "unit",
  ],
  // Per-unit price ("Preu" / "Precio" / "Price").
  price: ["preu", "precio", "price", "cotitzacio", "cotizacion", "quote"],
  // Transaction date ("Data" / "Fecha" / "Date").
  date: ["data", "fecha", "date"],
};

function cellHasAny(cell: string, words: string[]): boolean {
  return words.some((w) => cell.includes(w));
}

function rowHasAny(cells: string[], words: string[]): boolean {
  return cells.some((c) => cellHasAny(c, words));
}

function findHeaderRow(
  matrix: unknown[][],
): { row: number; format: SheetFormat } | null {
  for (let i = 0; i < Math.min(matrix.length, 10); i++) {
    const row = matrix[i] ?? [];
    const cells = row.map((c) => normalizeHeader(c));
    const col0 = cells[0] ?? "";
    const col1 = cells[1] ?? "";

    const nameInCol0 = cellHasAny(col0, HEADER_WORDS.name);
    const sharesInCol1 = cellHasAny(col1, HEADER_WORDS.shares);
    const sharesAnywhere = rowHasAny(cells, HEADER_WORDS.shares);
    const priceAnywhere = rowHasAny(cells, HEADER_WORDS.price);
    const dateAnywhere = rowHasAny(cells, HEADER_WORDS.date);

    // "moviments": a dated transaction log. The defining trait vs the holdings
    // snapshot is per-row buy/sell DATE columns, so require a date column.
    if ((nameInCol0 || sharesInCol1) && sharesAnywhere && dateAnywhere) {
      return { row: i, format: "moviments" };
    }
    // "cartera": a holdings snapshot — shares in col 1 and a price column,
    // no per-row dates (those rows would have matched "moviments" above).
    if (sharesInCol1 && priceAnywhere) {
      return { row: i, format: "cartera" };
    }
  }
  return null;
}

function parsePortfolioSheet(
  sheet: XLSX.WorkSheet,
  portfolioName: string,
): { txns: Transaction[]; warnings: string[]; excluded: ExcludedRow[] } {
  const matrix = rowsToMatrix(sheet);
  const header = findHeaderRow(matrix);
  const warnings: string[] = [];
  const excluded: ExcludedRow[] = [];

  if (!header) {
    warnings.push(
      `Sheet "${portfolioName}": no header row with "Nom" + "titols" found.`,
    );
    return { txns: [], warnings, excluded };
  }

  const txns: Transaction[] = [];
  const feesAt = feeColumns(matrix[header.row] ?? []);

  // The "colour column A to exclude this row" convention only makes sense as a
  // SELECTIVE marker. Some spreadsheets fill EVERY data row with a table style
  // or banding colour — there the fills are decorative, not opt-outs. Detect
  // that case (colours covering a large share of rows) and ignore the fills
  // entirely, so a styled sheet still imports instead of dropping every row.
  let dataRowCount = 0;
  let filledRowCount = 0;
  for (let i = header.row + 1; i < matrix.length; i++) {
    const row = matrix[i] ?? [];
    const t =
      header.format === "cartera" ? asTickerString(row[0]) : asString(row[0]);
    if (!t) continue;
    dataRowCount++;
    if (getRowExclusionColor(sheet, i)) filledRowCount++;
  }
  const filledFraction = dataRowCount > 0 ? filledRowCount / dataRowCount : 0;
  // Honour the fills as exclusions only when they mark a clear minority of
  // rows; a third or more means it's decorative styling, not selective opt-out.
  const honorExclusions = filledFraction < 0.34;

  let sellYear: number | null = null;
  for (let i = header.row + 1; i < matrix.length; i++) {
    const row = matrix[i] ?? [];

    if (header.format === "cartera") {
      const rawLabel = asString(row[0]);
      if (rawLabel) {
        const yearMatch = rawLabel.match(/^Vendes\s+(\d{4})$/i);
        if (yearMatch) {
          sellYear = parseInt(yearMatch[1], 10);
          continue;
        }
      }
    }

    const ticker =
      header.format === "cartera"
        ? asTickerString(row[0])
        : asString(row[0]);
    if (!ticker) continue;

    const exclusionColor = honorExclusions ? getRowExclusionColor(sheet, i) : null;
    if (exclusionColor) {
      excluded.push({
        ticker,
        portfolio: portfolioName,
        row: i + 1,
        color: exclusionColor,
      });
      continue;
    }

    if (header.format === "cartera") {

      const shares = asNumber(row[1]);
      const buyPrice = asNumber(row[2]);
      const buyValue = asNumber(row[3]);
      if (shares == null || shares <= 0 || buyPrice == null) continue;

      if (sellYear) {
        const sellPrice = asNumber(row[4]);
        const sellValue = asNumber(row[5]);
        const result = asNumber(row[6]);
        txns.push({
          ticker,
          shares,
          buyPrice,
          buyValue,
          buyDate: null,
          sellShares: shares,
          sellPrice,
          sellValue,
          sellDate: `${sellYear}-07-01`,
          result,
          portfolio: portfolioName,
        });
      } else {
        txns.push({
          ticker,
          shares,
          buyPrice,
          buyValue,
          buyDate: null,
          sellShares: null,
          sellPrice: null,
          sellValue: null,
          sellDate: null,
          result: null,
          portfolio: portfolioName,
        });
      }
      continue;
    }

    const buyShares = asNumber(row[1]);
    const buyPrice = asNumber(row[2]);
    const buyValue = asNumber(row[3]);
    const buyDate = asDateISO(row[4]);

    const sellShares = asNumber(row[5]);
    const sellPrice = asNumber(row[6]);
    const sellValue = asNumber(row[7]);
    const sellDate = asDateISO(row[8]);
    const result = asNumber(row[9]);

    const isBuy = buyShares != null && buyPrice != null;
    const isSell = sellShares != null && sellPrice != null;
    if (!isBuy && !isSell) continue;

    txns.push({
      ticker,
      shares: isBuy ? (buyShares ?? 0) : 0,
      buyPrice: isBuy ? buyPrice : null,
      buyValue: isBuy ? buyValue : null,
      buyDate: isBuy ? buyDate : null,
      sellShares: isSell ? sellShares : null,
      sellPrice: isSell ? sellPrice : null,
      sellValue: isSell ? sellValue : null,
      sellDate: isSell ? sellDate : null,
      result,
      portfolio: portfolioName,
      ...rowFees(row, feesAt, isBuy, isSell),
    });
  }

  return { txns, warnings, excluded };
}

type FeeColumns = { buy: number; sell: number; any: number };

/**
 * The template's optional fee columns, after its ten fixed ones: one for
 * purchases and one for sales, or a single one. -1 when there is none.
 */
function feeColumns(header: unknown[]): FeeColumns {
  const at: FeeColumns = { buy: -1, sell: -1, any: -1 };
  header.forEach((cell, i) => {
    const h = normalizeHeader(cell);
    if (i < 10 || !/comissi|comisi|commission|\bfees?\b/.test(h)) return;
    const leg = /compra|\bbuy|purchase/.test(h) ? "buy" : /vend|venta|\bsell|\bsale/.test(h) ? "sell" : "any";
    if (at[leg] < 0) at[leg] = i;
  });
  return at;
}

function rowFees(
  row: unknown[],
  at: FeeColumns,
  isBuy: boolean,
  isSell: boolean,
): Pick<Transaction, "buyFees" | "sellFees"> {
  const read = (i: number) => {
    const n = i < 0 ? null : asNumber(row[i]);
    return n == null ? null : Math.abs(n);
  };
  // One fee on a row with both a purchase and a sale: no telling whose it is.
  const shared = isBuy && isSell ? null : read(at.any);
  const buyFees = isBuy ? (read(at.buy) ?? shared) : null;
  const sellFees = isSell ? (read(at.sell) ?? shared) : null;
  return { ...(buyFees != null && { buyFees }), ...(sellFees != null && { sellFees }) };
}

function parseDividendsSheet(sheet: XLSX.WorkSheet): {
  dividends: Dividend[];
  interests: Interest[];
} {
  // Columns are read by position, so count them from A even when the sheet's
  // used range starts later (no interest written down: it starts at E).
  const used = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
  const matrix = rowsToMatrix({
    ...sheet,
    "!ref": XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: used.e }),
  });
  const dividends: Dividend[] = [];
  const interests: Interest[] = [];

  // Optional columns after the fixed ones, found by their header.
  let grossAt = -1;
  let taxAt = -1;
  for (const row of matrix.slice(0, 10)) {
    (row ?? []).forEach((cell, i) => {
      if (i < 7 || typeof cell !== "string") return;
      const h = normalizeHeader(cell);
      if (grossAt < 0 && /\b(brut|bruto|gross)\b/.test(h)) grossAt = i;
      else if (taxAt < 0 && /retencio|retencion|withh/.test(h)) taxAt = i;
    });
  }

  // Layout (per the user's Excel):
  //  Col 0: interest date | Col 1: interest amount
  //  Col 4: dividend ticker | Col 5: amount | Col 6: date
  for (const row of matrix) {
    if (!row) continue;

    const intDate = asDateISO(row[0]);
    const intAmount = asNumber(row[1]);
    if (intDate != null && intAmount != null) {
      interests.push({
        date: intDate,
        amount: intAmount,
      });
    }

    const divTicker = asString(row[4]);
    const divAmount = asNumber(row[5]);
    const divDate = asDateISO(row[6]);
    // Skip headers ("Dividends", "Acció", "Stock"…) and the total row. Whole
    // words only: Acciona and TotalEnergies are companies.
    const notATicker =
      /^(dividends?|dividendos?|accions?|accio|acciones|stocks?|tickers?)\b|^(sub)?total( (dividend|general|any|ano|year|rebut|recibido|received|brut|net|\d{4}).*)?:?$/;
    if (
      divTicker &&
      !notATicker.test(normalizeHeader(divTicker)) &&
      divAmount != null
    ) {
      const gross = grossAt < 0 ? null : asNumber(row[grossAt]);
      const tax = taxAt < 0 ? null : asNumber(row[taxAt]);
      dividends.push({
        ticker: divTicker,
        amount: divAmount,
        date: divDate,
        ...(gross != null && { gross }),
        ...(tax != null && { withholding: Math.abs(tax) }),
      });
    }
  }

  return { dividends, interests };
}

function parseFiscalitatSheet(sheet: XLSX.WorkSheet): Transaction[] {
  const matrix = rowsToMatrix(sheet);
  const txns: Transaction[] = [];
  let currentYear: number | null = null;

  for (const row of matrix) {
    if (!row) continue;
    const col0 = asString(row[0]);
    if (!col0) continue;

    const yearMatch = col0.match(/^VENDES\s+(\d{4})$/i);
    if (yearMatch) {
      currentYear = parseInt(yearMatch[1], 10);
      continue;
    }

    if (currentYear == null) continue;

    const shares = asNumber(row[1]);
    const buyPrice = asNumber(row[2]);
    const buyCost = asNumber(row[3]);
    const sellPrice = asNumber(row[4]);
    const sellValue = asNumber(row[5]);
    const result = asNumber(row[6]);

    if (shares == null || shares <= 0 || buyPrice == null) continue;

    txns.push({
      ticker: col0,
      shares,
      buyPrice,
      buyValue: buyCost,
      buyDate: null,
      sellShares: shares,
      sellPrice,
      sellValue,
      sellDate: `${currentYear}-07-01`,
      result,
      portfolio: "FISCALITAT",
    });
  }

  return txns;
}

function parseWealthSheet(sheet: XLSX.WorkSheet): WealthEntry[] {
  const matrix = rowsToMatrix(sheet);
  const entries: WealthEntry[] = [];
  let currentCategory: "stocks" | "cash" | null = null;

  for (const row of matrix) {
    if (!row) continue;
    const colA = asString(row[0]);
    const colB = asString(row[1]);
    const colC = asNumber(row[2]);

    if (colA) {
      const lower = normalizeHeader(colA);
      if (
        lower.includes("accio") || // accions / acciones
        lower.includes("accion") ||
        lower.includes("stock") ||
        lower.includes("equit") || // equities
        lower.includes("titol") ||
        lower.includes("titulo")
      ) {
        currentCategory = "stocks";
      } else if (
        lower.includes("efectiu") ||
        lower.includes("efectivo") ||
        lower.includes("cash") ||
        lower.includes("compte") ||
        lower.includes("cuenta") ||
        lower.includes("account")
      ) {
        currentCategory = "cash";
      }
    }

    if (
      colB &&
      colC != null &&
      currentCategory &&
      !colB.toLowerCase().includes("total")
    ) {
      entries.push({
        category: currentCategory,
        label: colB,
        value: colC,
      });
    }
  }

  return entries;
}

// TrimmTrack's template, recognised strictly: shares in the 2nd and 6th
// columns with a date between them. Used where the sheet's name doesn't say
// what it is (a CSV has no sheet name).
function looksLikeTemplate(matrix: unknown[][]): boolean {
  const header = findHeaderRow(matrix);
  if (!header || header.format !== "moviments") return false;
  const cells = (matrix[header.row] ?? []).map(normalizeHeader);
  return (
    cellHasAny(cells[1] ?? "", HEADER_WORDS.shares) &&
    cellHasAny(cells[4] ?? "", HEADER_WORDS.date) &&
    cellHasAny(cells[5] ?? "", HEADER_WORDS.shares)
  );
}

function readWorkbook(buffer: ArrayBuffer): XLSX.WorkBook {
  // A CSV is split here, not by SheetJS, which would guess at dates and
  // decimals: "03/04/2024" and "1.234,56" must reach the readers as text.
  const text = decodeText(buffer);
  if (text != null) {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(parseCsv(text)), "CSV");
    return workbook;
  }
  // `cellStyles: true` is what makes per-cell `s` (style) available, which
  // we use to detect rows the user marked with a coloured fill in column A
  // to opt out of the import.
  return XLSX.read(buffer, {
    type: "array",
    cellDates: false,
    cellStyles: true,
    cellNF: true, // number formats: how a sheet says its prices are in dollars
  });
}

/**
 * Reads TrimmTrack's template or a table with English column names, from any
 * spreadsheet or CSV. `fallbackCurrency` is what an English table is taken to
 * be in when nothing in it says so; the template is in EUR, as always.
 */
export function parseWorkbook(
  buffer: ArrayBuffer,
  { fallbackCurrency = "USD" }: { fallbackCurrency?: string } = {},
): ParsedWorkbook {
  const workbook = readWorkbook(buffer);
  const transactions: Transaction[] = [];
  const warnings: string[] = [];
  const excluded: ExcludedRow[] = [];

  const skipSheets = new Set<string>();

  // Tables with English columns, wherever they are. Returns true when the
  // sheet was one, even if nothing in it could be imported, so the positional
  // template reader never gets to take a "Last price" for a purchase price.
  const notices: ImportNotice[] = [];
  let brokerRows: Transaction[] = [];
  let currencyKnown = true;
  const isins: Record<string, IsinHint> = {};
  const brokerDividends: Dividend[] = [];
  const brokerInterests: Interest[] = [];
  const readAsBrokerTable = (name: string): boolean => {
    const sheet = workbook.Sheets[name];
    const file = readBrokerFile(rowsToMatrix(sheet), name.trim());
    if (file) {
      brokerRows.push(...file.transactions);
      brokerDividends.push(...file.dividends);
      brokerInterests.push(...file.interests);
      notices.push(...file.notices);
      Object.assign(isins, file.isins);
      skipSheets.add(name);
      return true;
    }
    const table = readBrokerTable(rowsToMatrix(sheet), {
      portfolio: name.trim(),
      fallbackCurrency,
      formatAt: (r, c) => {
        const z = (sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined)?.z;
        return z == null ? null : String(z);
      },
      fillAt: (r, c) => getRowExclusionColor(sheet, r, c),
    });
    if (!table) return false;
    brokerRows.push(...table.transactions);
    notices.push(...table.notices);
    excluded.push(...table.excluded.map((e) => ({ ...e, portfolio: name.trim() })));
    if (!table.currencyKnown) currencyKnown = false;
    skipSheets.add(name);
    return true;
  };

  for (const name of workbook.SheetNames) {
    const lower = name.trim().toLowerCase();
    if (PORTFOLIO_SHEET_PREFIXES.some((p) => lower.startsWith(p))) {
      if (readAsBrokerTable(name)) continue;
      const { txns, warnings: w, excluded: ex } = parsePortfolioSheet(
        workbook.Sheets[name],
        name.trim(),
      );
      transactions.push(...txns);
      warnings.push(...w);
      excluded.push(...ex);
      skipSheets.add(name);
    }
  }

  // If no "Portfolio …" sheets matched, try the CARTERA PROVES format:
  // any sheet whose header row has "Nº Titols" / "Titols" in col 1 and
  // a FISCALITAT sheet with "VENDES XXXX" year sections.
  if (transactions.length === 0 && brokerRows.length === 0) {
    for (const name of workbook.SheetNames) {
      if (skipSheets.has(name)) continue;
      if (readAsBrokerTable(name)) continue;
      const lower = name.trim().toLowerCase();
      if (lower === "fiscalitat" || lower.includes("dades") || lower.includes("hoja")) continue;
      const sheet = workbook.Sheets[name];
      const matrix = rowsToMatrix(sheet);
      const header = findHeaderRow(matrix);
      if (header?.format === "cartera" || looksLikeTemplate(matrix)) {
        const { txns, warnings: w, excluded: ex } = parsePortfolioSheet(
          sheet,
          name.trim(),
        );
        transactions.push(...txns);
        warnings.push(...w);
        excluded.push(...ex);
        skipSheets.add(name);
      }
    }

    for (const name of workbook.SheetNames) {
      if (name.trim().toLowerCase() === "fiscalitat") {
        const sellTxns = parseFiscalitatSheet(workbook.Sheets[name]);
        transactions.push(...sellTxns);
        skipSheets.add(name);
      }
    }
  }

  const divHit = findSheet(workbook, DIV_SHEET_CANDIDATES);
  const { dividends, interests } = divHit
    ? parseDividendsSheet(divHit.sheet)
    : { dividends: [], interests: [] };
  const inBook = <T extends { currency?: string | null }>(r: T): T =>
    r.currency === BOOK_CURRENCY ? { ...r, currency: null } : r;
  dividends.push(...brokerDividends.map(inBook));
  interests.push(...brokerInterests.map(inBook));

  const wealthHit = findSheet(workbook, WEALTH_SHEET_CANDIDATES);
  const wealth = wealthHit ? parseWealthSheet(wealthHit.sheet) : [];

  // Repeats across sheets go first; repeats within a sheet are real fills.
  const settled = settleSales(dropRepeatedSheets(brokerRows));
  brokerRows = settled.transactions;
  if (settled.missing.length > 0) {
    notices.push({ code: "missingPurchases", list: settled.missing.join(", ") });
  }
  const templateRows = transactions.length;
  transactions.push(...brokerRows.map(inBook));

  if (transactions.length === 0) {
    warnings.push("No portfolio sheet was successfully parsed.");
  }

  void PORTFOLIO_SHEETS;

  const codes = new Set(transactions.map((t) => t.currency ?? BOOK_CURRENCY));
  return {
    transactions,
    dividends,
    interests,
    wealth,
    warnings,
    excluded,
    notices,
    currency: {
      code: codes.size > 1 ? null : ([...codes][0] ?? null),
      // The template never says its currency: EUR is its convention.
      source: templateRows > 0 || !currencyKnown ? "assumed" : "file",
    },
    isins,
  };
}

/** The same file with tickers in place of the ISINs that were looked up. */
export function withTickers(parsed: ParsedWorkbook, tickers: Record<string, string>, unknown: string[]): ParsedWorkbook {
  const named = <T extends { ticker: string }>(r: T): T =>
    tickers[r.ticker] ? { ...r, ticker: tickers[r.ticker] } : r;
  return {
    ...parsed,
    transactions: parsed.transactions.map(named),
    dividends: parsed.dividends.map(named),
    notices: unknown.length > 0 ? [...parsed.notices, { code: "unknownIsin", list: unknown.join(", ") }] : parsed.notices,
    isins: {},
  };
}

/** The same table pasted in two sheets counts once. */
function dropRepeatedSheets(txns: Transaction[]): Transaction[] {
  const bySheet = new Map<string, Transaction[]>();
  for (const t of txns) bySheet.set(t.portfolio, [...(bySheet.get(t.portfolio) ?? []), t]);
  const seen = new Set<string>();
  const out: Transaction[] = [];
  for (const rows of bySheet.values()) {
    const key = JSON.stringify(rows.map((t) => ({ ...t, portfolio: "" })));
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(...rows);
  }
  return out;
}

/** The user's answer to "which currency are these prices in?". */
export function withCurrency(parsed: ParsedWorkbook, code: string): ParsedWorkbook {
  const currency = code === BOOK_CURRENCY ? null : code;
  return {
    ...parsed,
    transactions: parsed.transactions.map((t) => ({ ...t, currency })),
    currency: { ...parsed.currency, code },
  };
}

export type DividendEvent = {
  ticker: string;
  exDate: string;
  amount: number;
  currency: string;
};

export type ComputedDividend = {
  ticker: string;
  exDate: string;
  sharesHeld: number;
  amountPerShare: number;
  total: number;
  currency: string;
};

export type Position = {
  ticker: string;
  shares: number;
  totalCost: number;
  avgCost: number;
  realizedPL: number;
  isOpen: boolean;
  /**
   * Weighted average buy price across ALL historical buys for the
   * ticker (not just the FIFO lots that remain). Used for closed
   * positions where `avgCost` is meaningless because there are no
   * remaining lots — this lets the closed table still show "I bought
   * this at X on average" rather than 0,00 € or a dust-induced number.
   */
  historicalAvgCost: number;
};

// Some brokerage exports use a longer name for a well-known ticker (e.g.
// "TESLA" instead of "TSLA"). These aliases are applied at the position-
// aggregation level so that buys and sells for the same company are always
// matched against each other regardless of which name the broker used.
const POSITION_ALIASES: Record<string, string> = {
  // Duplicates within the spreadsheet (same stock, different label)
  TESLA: "TSLA",
  "BANCO SANTANDER": "SAN",
  CAIXABANK: "CABK",
  CAIXABANC: "CABK",
  ENAGAS: "ENG",
  MAPFRE: "MAP",
  GRIFOLS: "GRF",
  REPSOL: "REP",
  "GAS NATURAL": "NGY",
  NATURGY: "NGY",

  // US stocks — full name → ticker
  ALIBABA: "BABA",
  ALPHABET: "GOOGL",
  AMAZON: "AMZN",
  AMBARELLA: "AMBA",
  APPLE: "AAPL",
  "ASTERA LABS": "ALAB",
  "AURA BIOSCIENCE": "AURA",
  BIOGEN: "BIIB",
  "CATALYST PHARMACEUTICAL": "CPRX",
  "COMCAST CORP": "CMCSA",
  "CONSTELLATION BRANDS": "STZ",
  INTUIT: "INTU",
  "JD.COM": "JD",
  "MARVELL TECHNOLOGY": "MRVL",
  MICRON: "MU",
  "NEBIUS GROUP": "NBIS",
  "NOVO NORDISK": "NVO",
  NVIDIA: "NVDA",
  PEPSICO: "PEP",
  "PLUG POWER": "PLUG",
  "RECURSION PHARMACEUTICAL": "RXRX",
  "REGENERON PHARMACEUTICAL": "REGN",
  RIVIAN: "RIVN",
  "SERVE ROBOTICS": "SERV",
  "SOUNDHOUND AI": "SOUN",
  "TREND MICRO": "TMICY",
  "ZETA GLOBAL": "ZETA",

  // Spanish/European stocks — full/alt name → short ticker
  "AEDAS HOMES": "AEDAS",
  CELLNEX: "CLNX",
  "PROSEGUR CASH": "CASH",
  LOGISTA: "LOG",
  MELIA: "MEL",
  NEINOR: "HOME",
  "ORYZON GENOMICS": "ORY",
  "PUIG BRANDS": "PUIG",
  SACYR: "SCYR",
  SOLARIA: "SLR",
  SOLTEC: "SOL",
  TUBACEX: "TUB",
  MEDIASET: "TL5",
  "LAR ESPAÑA": "LRE",
  LVMH: "MC",
  "PHYSICAL PALLADIUM ETF": "PPFA",
};

export function normalizeTicker(raw: string): string {
  const upper = raw.trim().toUpperCase();
  return POSITION_ALIASES[upper] ?? upper;
}

// Drop transactions that are byte-for-byte the same record. The user's
// brokerage exports sometimes list the same buy in two sheets (e.g.
// "Portfolio 1" and "Portfolio 2"), which would double-count cost basis
// and inflate avg-cost. We dedupe on every numeric/date field but ignore
// the `portfolio` source so cross-sheet duplicates collapse.
export function dedupeTransactions(txns: Transaction[]): Transaction[] {
  const seen = new Set<string>();
  const out: Transaction[] = [];
  for (const t of txns) {
    const key = [
      t.ticker,
      t.shares,
      t.buyPrice ?? "",
      t.buyValue ?? "",
      t.buyDate ?? "",
      t.sellShares ?? "",
      t.sellPrice ?? "",
      t.sellValue ?? "",
      t.sellDate ?? "",
      t.result ?? "",
      t.currency ?? "",
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

// Dust threshold: any remaining position worth less than this many EUR at
// cost is treated as effectively closed. Catches share-fraction residues
// from partial sales (e.g. 0.0001 SMCI shares left over) without hiding
// genuinely small but valuable holdings (e.g. 0.001 BTC).
const DUST_COST_EUR = 1;

type Lot = { shares: number; cost: number };
type Event =
  | { kind: "buy"; date: string; shares: number; cost: number }
  | { kind: "sell"; date: string; shares: number; result: number };

export function aggregatePositions(txns: Transaction[]): Position[] {
  // FIFO lot accounting. Each buy adds a lot; each sell consumes shares
  // from the OLDEST lots first, removing their proportional cost basis.
  // The avg cost shown for an open position is the weighted average of
  // the lots that actually remain — so a ticker that was fully sold and
  // later rebought at different prices reflects only the new lots, like
  // Trading 212 / IBKR / etc. would show. Realized P&L still sums the
  // broker-reported `result` column directly.
  const deduped = dedupeTransactions(txns);

  const byTicker = new Map<string, Transaction[]>();
  for (const t of deduped) {
    const ticker = normalizeTicker(t.ticker);
    const list = byTicker.get(ticker) ?? [];
    list.push(t);
    byTicker.set(ticker, list);
  }

  const positions: Position[] = [];
  for (const [ticker, tlist] of byTicker) {
    const events: Event[] = [];
    for (const t of tlist) {
      if (t.buyPrice != null && t.shares > 0) {
        events.push({
          kind: "buy",
          // Null buy dates are placed at the very beginning of history so
          // they participate in FIFO and can be consumed by subsequent sells
          // (a null date means the broker omitted it, not that it's in the
          // future). Null sell dates remain at 9999 — if we don't know when
          // a sale happened we conservatively place it last.
          date: t.buyDate ?? "1900-01-01",
          shares: t.shares,
          cost: t.buyValue ?? t.shares * t.buyPrice,
        });
      }
      if (t.sellShares != null && t.sellShares > 0) {
        events.push({
          kind: "sell",
          date: t.sellDate ?? "9999-12-31",
          shares: t.sellShares,
          result: t.result ?? 0,
        });
      }
    }
    // Sort events chronologically. Buys before sells on the same day so
    // a same-day buy-and-sell can be matched against the new lot.
    events.sort((a, b) => {
      const cmp = a.date.localeCompare(b.date);
      if (cmp !== 0) return cmp;
      return a.kind === "buy" ? -1 : 1;
    });

    const lots: Lot[] = [];
    let realizedPL = 0;
    // Track the historical buy totals before any FIFO consumption, so
    // we can still report a meaningful "average buy price" for closed
    // positions where the FIFO lots are gone.
    let buyTotalShares = 0;
    let buyTotalCost = 0;
    // "Owed" shares accumulate when a sell arrives before any matching buy
    // lot exists (e.g. a position opened before the Excel history starts,
    // or a trade whose buy and sell rows appear out of date order). The owed
    // counter absorbs the FRONT of subsequent buy lots so that those shares
    // do not artificially inflate the open position.
    let owedShares = 0;

    for (const ev of events) {
      if (ev.kind === "buy") {
        buyTotalShares += ev.shares;
        buyTotalCost += ev.cost;
        if (owedShares > 0) {
          const absorbed = Math.min(owedShares, ev.shares);
          owedShares -= absorbed;
          const remainder = ev.shares - absorbed;
          if (remainder > 1e-9) {
            lots.push({ shares: remainder, cost: ev.cost * (remainder / ev.shares) });
          }
        } else {
          lots.push({ shares: ev.shares, cost: ev.cost });
        }
        continue;
      }
      let remaining = ev.shares;
      while (remaining > 1e-9 && lots.length > 0) {
        const lot = lots[0];
        if (lot.shares <= remaining + 1e-9) {
          remaining -= lot.shares;
          lots.shift();
        } else {
          const pct = remaining / lot.shares;
          lot.cost = lot.cost - lot.cost * pct;
          lot.shares = lot.shares - remaining;
          remaining = 0;
        }
      }
      // Shares that couldn't be matched against any lot — record the debt so
      // future buys can cover them without creating phantom open positions.
      if (remaining > 1e-9) owedShares += remaining;
      realizedPL += ev.result;
    }

    const remainingShares = lots.reduce((s, l) => s + l.shares, 0);
    const remainingCost = lots.reduce((s, l) => s + l.cost, 0);

    if (remainingShares <= 1e-6 && realizedPL === 0) continue;

    const avgCost = remainingShares > 0 ? remainingCost / remainingShares : 0;
    const historicalAvgCost =
      buyTotalShares > 0 ? buyTotalCost / buyTotalShares : 0;
    // A position counts as "open" only if there's a meaningful amount of
    // cost left in it. Collapses dust (e.g. 0.0001 shares left over from
    // rounding in a "sold all" transaction) into the closed bucket.
    // An unknown cost (NaN: no exchange rate yet) is not dust: still open.
    const isOpen = !(remainingCost < DUST_COST_EUR);
    positions.push({
      ticker,
      shares: Math.max(remainingShares, 0),
      totalCost: Math.max(remainingCost, 0),
      avgCost,
      realizedPL,
      isOpen,
      historicalAvgCost,
    });
  }

  return positions.sort((a, b) => b.totalCost - a.totalCost);
}

export type YearlyPL = {
  year: number;
  total: number;
  byTicker: { ticker: string; pl: number }[];
};

export function computeRealizedPLByYear(txns: Transaction[]): YearlyPL[] {
  const deduped = dedupeTransactions(txns);
  const yearMap = new Map<number, Map<string, number>>();

  for (const t of deduped) {
    if (t.sellShares == null || t.sellShares <= 0 || t.result == null) continue;
    const year = t.sellDate ? parseInt(t.sellDate.slice(0, 4), 10) : null;
    if (!year || !Number.isFinite(year)) continue;

    const ticker = normalizeTicker(t.ticker);
    if (!yearMap.has(year)) yearMap.set(year, new Map());
    const tickerMap = yearMap.get(year)!;
    tickerMap.set(ticker, (tickerMap.get(ticker) ?? 0) + t.result);
  }

  const results: YearlyPL[] = [];
  for (const [year, tickerMap] of yearMap) {
    const byTicker = [...tickerMap.entries()]
      .map(([ticker, pl]) => ({ ticker, pl }))
      .sort((a, b) => b.pl - a.pl);
    results.push({ year, total: byTicker.reduce((s, t) => s + t.pl, 0), byTicker });
  }

  return results.sort((a, b) => b.year - a.year);
}

/**
 * What each ex-date paid on the shares held that day: bought before it and not
 * sold before it (selling ON the ex-date still collects, buying on it does not).
 *
 * A sale with no date takes its shares out of every ex-date: we can't tell
 * which dividends came before it, and income that was never received is worse
 * than income left out.
 */
export function computeAutoDividends(
  txns: Transaction[],
  events: DividendEvent[],
): ComputedDividend[] {
  const deduped = dedupeTransactions(txns);

  const txnsByTicker = new Map<string, Transaction[]>();
  for (const t of deduped) {
    const ticker = normalizeTicker(t.ticker);
    const list = txnsByTicker.get(ticker) ?? [];
    list.push(t);
    txnsByTicker.set(ticker, list);
  }

  const results: ComputedDividend[] = [];

  for (const ev of events) {
    const evTicker = normalizeTicker(ev.ticker);
    const tickerTxns = txnsByTicker.get(evTicker);
    if (!tickerTxns) continue;

    let shares = 0;
    for (const t of tickerTxns) {
      if (t.buyPrice != null && t.shares > 0 && t.buyDate != null) {
        if (t.buyDate < ev.exDate) shares += t.shares;
      }
      if (t.sellShares != null && t.sellShares > 0) {
        if (t.sellDate == null || t.sellDate < ev.exDate) shares -= t.sellShares;
      }
    }
    shares = Math.max(shares, 0);

    if (shares > 0) {
      results.push({
        ticker: evTicker,
        exDate: ev.exDate,
        sharesHeld: shares,
        amountPerShare: ev.amount,
        total: shares * ev.amount,
        currency: ev.currency,
      });
    }
  }

  return results;
}
