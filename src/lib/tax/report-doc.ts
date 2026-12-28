// The annual report as headings, tables and notes, in the reader's language.
// The page, the Excel, the PDF and the Word file are all drawn from this, so
// they cannot say different things.

import type { TFunction } from "i18next";
import { formatMoney } from "../currency";
import { tradeFees, type AnnualReport, type ReportSection, type Tally } from "./annual-report";
import type { Disposal } from "./disposals";

export type Cell =
  | string
  | { money: number; currency: string; tone?: boolean }
  | { number: number }
  /** `yearOnly` when the day isn't known. */
  | { date: string; yearOnly?: boolean };

export type DocTable = {
  kind: "summary" | "sales" | "dividends";
  currency: string;
  heading: string;
  columns: { label: string; right?: boolean }[];
  rows: Cell[][];
  total?: Cell[];
};

export type ReportDoc = {
  title: string;
  /** Set on the sample: goes on every page and every sheet. */
  sample: string | null;
  tables: DocTable[];
  notesTitle: string;
  notes: string[];
  methodTitle: string;
  method: string[];
  disclaimer: string;
  locale: string;
  filename: string;
};

export function cellText(c: Cell, locale: string): string {
  if (typeof c === "string") return c;
  if ("money" in c) return formatMoney(c.money, c.currency, locale);
  if ("number" in c) return new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(c.number);
  if (c.yearOnly) return c.date.slice(0, 4);
  return new Date(`${c.date}T00:00:00Z`).toLocaleDateString(locale, {
    timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric",
  });
}

const METHOD = ["fifo", "year", "countries", "currency", "splits"] as const;

export function buildReportDoc(
  report: AnnualReport,
  t: TFunction,
  locale: string,
  { sample = false }: { sample?: boolean } = {},
): ReportDoc {
  const k = (key: string, opts?: Record<string, unknown>) => t(`annualReport.${key}`, opts ?? {});
  const several = report.sections.length > 1;
  const missing = k("missing");

  const tables = report.sections.flatMap((s): DocTable[] => {
    const money = (n: number | null, tone = false): Cell =>
      n == null ? missing : { money: n, currency: s.currency, ...(tone && { tone }) };
    // "3 of 5" next to a sum that only some of the rows support.
    const tally = (x: Tally): [Cell, string] => {
      if (x.of === 0) return [money(0), ""];
      if (x.known === 0) return [missing, ""];
      return [money(x.total), x.known < x.of ? k("knownOf", { known: x.known, of: x.of }) : ""];
    };
    const heading = (key: string) => k(key) + (several ? ` (${s.currency})` : "");
    const inData = (present: boolean, n: number): Cell => (present ? money(n) : missing);
    const known = s.disposals.filter((d) => d.gain != null);

    const summary: Cell[][] = [
      [k("rows.proceeds"), money(s.proceeds), ""],
      [k("rows.cost"), money(s.cost), ""],
      [k("rows.gains"), money(s.gains), ""],
      [k("rows.losses"), money(s.losses), ""],
      [k("rows.net"), money(s.net, true), known.length < s.disposals.length ? k("knownOf", { known: known.length, of: s.disposals.length }) : ""],
      [k("rows.dividends"), inData(report.hasDividends, s.dividendsReceived), ""],
      ...(s.dividends.length > 0 ? [[k("rows.gross"), ...tally(s.dividendsGross)]] : []),
      report.hasDividends ? [k("rows.withholding"), ...tally(s.withholding)] : [k("rows.withholding"), missing, ""],
      ...(s.interestCount > 0 ? [[k("rows.interest"), money(s.interest), ""]] : []),
      [k("rows.fees"), ...tally(tradeFees(s))],
    ];

    const partly = summary.some((r) => r[2] !== "");

    const out: DocTable[] = [
      {
        kind: "summary",
        currency: s.currency,
        heading: heading("summaryTitle"),
        columns: [
          { label: k("columns.concept") },
          { label: k("columns.amount"), right: true },
          ...(partly ? [{ label: k("columns.coverage") }] : []),
        ],
        rows: partly ? summary : summary.map((r) => r.slice(0, 2)),
      },
    ];
    if (s.disposals.length > 0) out.push(salesTable(s));
    if (s.dividends.length > 0) out.push(dividendsTable(s));
    return out;

    function bought(d: Disposal): Cell {
      if (!d.boughtFrom) return missing;
      return d.boughtFrom === d.boughtTo ? { date: d.boughtFrom } : k("severalDates");
    }

    function salesTable(x: ReportSection): DocTable {
      return {
        kind: "sales",
        currency: x.currency,
        heading: heading("salesTitle"),
        columns: [
          { label: k("columns.stock") },
          { label: k("columns.bought") },
          { label: k("columns.sold") },
          { label: k("columns.shares"), right: true },
          { label: k("columns.proceeds"), right: true },
          { label: k("columns.cost"), right: true },
          { label: k("columns.saleFee"), right: true },
          { label: k("columns.result"), right: true },
        ],
        rows: x.disposals.map((d) => [
          d.ticker,
          bought(d),
          { date: d.sellDate!, yearOnly: d.yearOnly },
          { number: d.shares },
          money(d.proceeds),
          money(d.cost),
          money(d.sellFees),
          money(d.gain, true),
        ]),
        total: [k("total"), "", "", "", money(x.proceeds), money(x.cost), tally(x.saleFees)[0], money(x.net, true)],
      };
    }

    function dividendsTable(x: ReportSection): DocTable {
      return {
        kind: "dividends",
        currency: x.currency,
        heading: heading("dividendsTitle"),
        columns: [
          { label: k("columns.stock") },
          { label: k("columns.paid") },
          { label: k("columns.gross"), right: true },
          { label: k("columns.withholding"), right: true },
          { label: k("columns.received"), right: true },
        ],
        rows: x.dividends.map((d) => [
          d.ticker,
          { date: d.date },
          money(d.gross),
          money(d.withholding),
          money(d.received),
        ]),
        total: [k("total"), "", tally(x.dividendsGross)[0], tally(x.withholding)[0], money(x.dividendsReceived)],
      };
    }
  });

  return {
    title: k("docTitle", { year: report.year }),
    sample: sample ? k("sampleLabel") : null,
    tables,
    notesTitle: k("notesTitle"),
    notes: report.notes.map((n) => t(n.code.includes(".") ? n.code : `annualReport.notes.${n.code}`, { ...n, n: n.count })),
    methodTitle: k("methodTitle"),
    method: METHOD.map((m) => k(`method.${m}`)),
    disclaimer: k("disclaimer"),
    locale,
    filename: `trimmtrack-${k("fileSlug")}-${report.year}${sample ? `-${k("sampleSlug")}` : ""}`,
  };
}
