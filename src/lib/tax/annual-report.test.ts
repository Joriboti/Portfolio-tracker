import { describe, expect, it } from "vitest";
import i18next, { type TFunction } from "i18next";
import * as XLSX from "xlsx";
import en from "../../locales/en.json";
import ca from "../../locales/ca.json";
import es from "../../locales/es.json";
import { parseWorkbook, type Transaction } from "../excel-parser";
import { matchFifo } from "../fifo-calc";
import { computeAnnualReport, reportYears, tradeFees } from "./annual-report";
import { disposalsFrom } from "./disposals";
import { computeEsReport, EMPTY_ES_ANSWERS } from "./es";
import { reportToDocx } from "./export-docx";
import { reportToPdf, wrap } from "./export-pdf";
import { reportToXlsx } from "./export-xlsx";
import { buildReportDoc, cellText } from "./report-doc";
import { SAMPLE_DATA, SAMPLE_YEAR } from "./sample";
import { measureText } from "../pdf";
import { crc32 } from "../zip";

const row = (over: Partial<Transaction>): Transaction => ({
  ticker: "AAA", shares: 0, buyPrice: null, buyValue: null, buyDate: null, sellShares: null,
  sellPrice: null, sellValue: null, sellDate: null, result: null, portfolio: "test", ...over,
});
const buy = (buyDate: string | null, shares: number, buyPrice: number, over: Partial<Transaction> = {}) =>
  row({ buyDate, shares, buyPrice, buyValue: shares * buyPrice, ...over });
const sell = (sellDate: string | null, sellShares: number, sellPrice: number, over: Partial<Transaction> = {}) =>
  row({ sellDate, sellShares, sellPrice, sellValue: sellShares * sellPrice, ...over });
const report = (transactions: Transaction[], year = 2025) =>
  computeAnnualReport({ transactions, dividends: [], interests: [] }, year);
const codes = (r: ReturnType<typeof report>) => r.notes.map((n) => n.code);

describe("disposalsFrom", () => {
  it("matches a sale in its own row against the oldest purchases, like the FIFO calculator", () => {
    const [d] = disposalsFrom([buy("2024-02-01", 10, 150), buy("2024-01-01", 10, 100), sell("2025-01-01", 15, 200)]);
    const calc = matchFifo([
      { type: "buy", shares: "10", price: "100" },
      { type: "buy", shares: "10", price: "150" },
      { type: "sell", shares: "15", price: "200" },
    ]);
    expect(d).toMatchObject({ basis: "fifo", cost: 1750, gain: 1250, boughtFrom: "2024-01-01", boughtTo: "2024-02-01" });
    expect(d.gain).toBe(calc.totalRealized);
  });

  it("uses the purchase of the same row, and leaves the rest of it for later sales", () => {
    const [a, b] = disposalsFrom([
      buy("2024-01-01", 10, 100, { sellShares: 4, sellPrice: 150, sellValue: 600, sellDate: "2025-01-01" }),
      sell("2025-02-01", 6, 110),
    ]);
    expect(a).toMatchObject({ basis: "row", cost: 400, gain: 200 });
    expect(b).toMatchObject({ basis: "fifo", cost: 600, gain: 60 });
  });

  it("does not pair a row whose sale came before its purchase", () => {
    const [d] = disposalsFrom([
      buy("2025-06-01", 5, 80, { sellShares: 5, sellPrice: 120, sellValue: 600, sellDate: "2025-01-01" }),
      buy("2024-01-01", 5, 100),
    ]);
    expect(d).toMatchObject({ basis: "fifo", cost: 500, gain: 100 });
  });

  it("never uses a purchase made after the sale", () => {
    const [d] = disposalsFrom([buy("2025-06-01", 5, 80), sell("2025-01-01", 5, 120)]);
    expect(d).toMatchObject({ basis: "unknown", cost: null, gain: null });
  });

  it("keeps the written result when the purchases are missing or undated", () => {
    expect(disposalsFrom([sell("2025-01-01", 5, 120, { result: 100 })])[0]).toMatchObject({
      basis: "recorded", proceeds: 600, cost: 500, gain: 100,
    });
    const undated = [buy(null, 5, 80), buy(null, 5, 90), sell("2025-01-01", 5, 120, { result: 190 })];
    expect(disposalsFrom(undated)[0]).toMatchObject({ basis: "recorded", gain: 190 });
  });

  it("says when the written result is another one", () => {
    const txns = [buy("2024-01-01", 10, 100), buy("2024-02-01", 10, 200), sell("2025-01-01", 10, 300, { result: 1500 })];
    expect(disposalsFrom(txns)[0]).toMatchObject({ gain: 2000, recordedGain: 1500 });
  });

  it("counts the fees in a purchase total, but not a total that is something else", () => {
    const cost = (buyValue: number) =>
      disposalsFrom([buy("2024-01-01", 10, 100, { buyValue }), sell("2025-01-01", 5, 150)])[0].cost;
    expect(cost(1004)).toBe(502);
    expect(cost(500)).toBe(500);
  });

  it("does not mix two currencies of the same stock", () => {
    const [d] = disposalsFrom([buy("2024-01-01", 5, 80, { currency: "USD" }), sell("2025-01-01", 5, 120)]);
    expect(d.basis).toBe("unknown");
  });
});

describe("computeAnnualReport", () => {
  it("adds the sample up", () => {
    const r = computeAnnualReport(SAMPLE_DATA, SAMPLE_YEAR);
    expect(r.sections).toHaveLength(1);
    const s = r.sections[0];
    // KO 15 of 40 bought for 2,402; AAPL 20 for 3,001 and 5 of 10 for 1,851.
    expect(s.disposals.map((d) => [d.ticker, d.gain])).toEqual([["NKE", -707], ["AAPL", 1197.5], ["KO", 118.25]]);
    expect(s.net).toBeCloseTo(608.75, 6);
    expect(s.proceeds - s.cost).toBeCloseTo(s.net, 6);
    expect(s.dividendsGross.total).toBeCloseTo(86.22, 6);
    expect(s.withholding.total).toBeCloseTo(12.94, 6);
    expect(s.dividendsReceived).toBeCloseTo(73.28, 6);
    expect(tradeFees(s)).toEqual({ total: 4, known: 4, of: 4 });
    expect(s.interest).toBe(18.4);
    expect(r.notes).toEqual([]);
  });

  it("agrees with the Spanish assistant on the same trades", () => {
    const r = computeAnnualReport(SAMPLE_DATA, 2025).sections[0];
    const es = computeEsReport({ year: 2025, ...SAMPLE_DATA, answers: EMPTY_ES_ANSWERS });
    expect(es.netSales).toBeCloseTo(r.net, 6);
    expect(es.dividendsTotal).toBeCloseTo(r.dividendsGross.total, 6);
  });

  it("leaves a sale with no cost out of both, and says so", () => {
    const txns = [sell("2025-03-01", 5, 100), buy("2024-01-01", 2, 10, { ticker: "BBB" }), sell("2025-03-01", 2, 15, { ticker: "BBB" })];
    const r = report(txns);
    expect(r.sections[0]).toMatchObject({ net: 10, proceeds: 30, cost: 20 });
    expect(r.notes).toContainEqual({ code: "unknownCost", count: 1, list: "AAA" });
    const es = computeEsReport({ year: 2025, transactions: txns, dividends: [], interests: [], answers: EMPTY_ES_ANSWERS });
    expect(es.netSales).toBe(10);
    expect(es.warnings).toContainEqual({ code: "unknown-cost", detail: "AAA" });
  });

  it("tells missing fees and withholding from zero", () => {
    const r = computeAnnualReport(
      {
        transactions: [buy("2025-01-01", 5, 80, { buyFees: 0 }), sell("2025-02-01", 5, 90)],
        dividends: [
          { ticker: "AAA", date: "2025-01-15", amount: 8.5, withholding: 1.5 },
          { ticker: "AAA", date: "2025-01-20", amount: 5 },
        ],
        interests: [],
      },
      2025,
    );
    const s = r.sections[0];
    expect(tradeFees(s)).toEqual({ total: 0, known: 1, of: 2 });
    expect(s.withholding).toEqual({ total: 1.5, known: 1, of: 2 });
    expect(s.dividends.map((d) => d.gross)).toEqual([10, null]);
    expect(codes(r)).toEqual(["fees", "withholding"]);
  });

  it("keeps currencies apart", () => {
    const r = report([
      buy("2024-01-01", 1, 10), sell("2025-01-01", 1, 15),
      buy("2024-01-01", 1, 10, { ticker: "BBB", currency: "USD" }), sell("2025-01-01", 1, 30, { ticker: "BBB", currency: "USD" }),
    ]);
    expect(r.sections.map((s) => [s.currency, s.net])).toEqual([["EUR", 5], ["USD", 20]]);
    expect(codes(r)).toContain("currencies");
  });

  it("offers the years that have something, and never one for undated rows", () => {
    expect(reportYears(SAMPLE_DATA)).toEqual([2025]);
    expect(reportYears({ transactions: [sell(null, 1, 1)], dividends: [], interests: [] })).toEqual([]);
  });
});

describe("optional columns in the spreadsheet", () => {
  it("reads fees and withholding tax from the template", () => {
    const wb = XLSX.utils.book_new();
    const trades = [
      ["Nom", "Nº titols", "Preu compra", "Valor compra", "Data compra", "Nº titols", "Preu venda", "Valor venda", "Data venda", "Resultat", "Comissió compra", "Comissió venda"],
      ["AAA", 10, 100, 1002, "2024-01-10", null, null, null, null, null, 2, null],
      ["AAA", null, null, null, null, 10, 120, 1199, "2025-01-10", null, null, 1],
    ];
    const income = [
      [null, null, null, null, "Acció", "Import", "Data", "Retenció", "Brut"],
      [null, null, null, null, "AAA", 8.5, "2025-02-01", 1.5, 10],
      [null, null, null, null, "AAA", 7, "2025-03-01"],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(trades), "Portfolio 1 (TR)");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(income), "Interessos i dividends");
    const parsed = parseWorkbook(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    expect(parsed.transactions.map((t) => [t.buyFees, t.sellFees])).toEqual([[2, undefined], [undefined, 1]]);
    expect(parsed.dividends).toEqual([
      { ticker: "AAA", amount: 8.5, date: "2025-02-01", gross: 10, withholding: 1.5 },
      { ticker: "AAA", amount: 7, date: "2025-03-01" },
    ]);
    expect(computeAnnualReport(parsed, 2025).sections[0].net).toBe(197);
  });

  it("reads fees from a broker's CSV", () => {
    const csv = "Date,Action,Symbol,Quantity,Price,Fees & Comm,Amount\n01/15/2024,Buy,AAA,10,$100.00,$1.00,-$1001.00\n01/20/2025,Sell,AAA,10,$120.00,$1.50,$1198.50\n";
    const parsed = parseWorkbook(new TextEncoder().encode(csv).buffer as ArrayBuffer);
    const s = computeAnnualReport(parsed, 2025).sections[0];
    expect([s.currency, s.net, s.saleFees.total]).toEqual(["USD", 197.5, 1.5]);
  });
});

describe("the report as files", () => {
  const LOCALES = { en: [en, "en-US"], ca: [ca, "ca-ES"], es: [es, "es-ES"] } as const;
  const tFor = (lang: keyof typeof LOCALES): TFunction => {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: lang, resources: { [lang]: { translation: LOCALES[lang][0] } }, interpolation: { escapeValue: false } });
    return i18n.t;
  };
  const docFor = (lang: keyof typeof LOCALES, data = SAMPLE_DATA) =>
    buildReportDoc(computeAnnualReport(data, 2025, { thisYear: 2025 }), tFor(lang), LOCALES[lang][1], { sample: true });

  it.each(["en", "ca", "es"] as const)("has every text in %s", (lang) => {
    // Rows that set off as many notes as possible.
    const data = {
      ...SAMPLE_DATA,
      transactions: [
        ...SAMPLE_DATA.transactions,
        sell("2025-03-01", 5, 100), sell("2025-03-02", 5, 100, { result: 3 }), sell(null, 1, 1),
        buy("2025-01-01", 1, 1, { currency: "USD" }),
      ],
      dividends: [...SAMPLE_DATA.dividends, { ticker: "KO", date: "2025-01-02", amount: 1 }],
    };
    const doc = docFor(lang, data);
    expect(doc.notes.length).toBeGreaterThanOrEqual(8);
    expect(JSON.stringify(doc)).not.toMatch(/annualReport\.|\{\{|undefined/);
  });

  it("writes amounts and dates as numbers in the Excel", () => {
    const wb = XLSX.read(reportToXlsx(docFor("en")), { type: "array" });
    expect(wb.SheetNames).toEqual(["Summary", "Sales", "Dividends", "Check before you use it"]);
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets.Sales, { header: 1, raw: true });
    expect(rows[1]).toEqual(["SAMPLE: made-up figures"]);
    expect(rows.at(-1)!.at(-1)).toBe(608.75);
    expect(XLSX.SSF.format("yyyy-mm-dd", rows[4][2] as number)).toBe("2025-04-08");
  });

  it("puts a long report on as many PDF pages as it needs, each marked", () => {
    const many = Array.from({ length: 90 }, (_, i) => [
      buy("2024-01-01", 1, 10, { ticker: `T${i}` }),
      sell("2025-01-01", 1, 12, { ticker: `T${i}` }),
    ]).flat();
    const pdf = reportToPdf(docFor("ca", { ...SAMPLE_DATA, transactions: many }));
    expect(pdf.pageCount).toBeGreaterThan(2);
    const text = new TextDecoder("latin1").decode(pdf.toBytes());
    expect(text.match(/EXEMPLE: xifres inventades/g)).toHaveLength(pdf.pageCount);
    expect(text).toContain("(T89)");
    expect(text).not.toContain("(?");
  });

  it("wraps text to the width given", () => {
    const text = "one two three four five six seven";
    const lines = wrap(text, 60, 9);
    expect(lines.join(" ")).toBe(text);
    expect(Math.max(...lines.map((l) => measureText(l, 9)))).toBeLessThanOrEqual(60);
  });

  it("escapes what a file may hold before writing the Word document", () => {
    const doc = docFor("en");
    doc.tables[1].rows[0][0] = "A<B & \u0001C";
    const text = new TextDecoder().decode(reportToDocx(doc));
    expect(text).toContain("A&lt;B &amp; C");
    expect(text).toContain(cellText({ money: 608.75, currency: "EUR" }, "en-US"));
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
});
