// One calendar year of a portfolio: sales, dividends, withholding tax and fees.
// No country's rules are applied beyond first in, first out, no amount is
// converted, and what the data doesn't say is reported as missing, never as 0.

import type { Dividend, Interest, Transaction } from "../excel-parser";
import { BOOK_CURRENCY } from "../money";
import { currencyOf } from "../txn-currency";
import { dedupeTransactions, normalizeTicker } from "../excel-parser";
import { disposalsFrom, type Disposal } from "./disposals";

export type ReportData = {
  transactions: Transaction[];
  dividends: Dividend[];
  interests: Interest[];
};

/** A sum of the rows that say it: 3 of 5 dividends state their withholding. */
export type Tally = { total: number; known: number; of: number };

export type ReportDividend = {
  ticker: string;
  date: string;
  received: number;
  gross: number | null;
  withholding: number | null;
};

/** Everything in one currency. Two currencies are never added together. */
export type ReportSection = {
  currency: string;
  disposals: Disposal[];
  /** Totals of the sales whose gain is known. */
  proceeds: number;
  cost: number;
  gains: number;
  losses: number;
  net: number;
  saleFees: Tally;
  purchaseFees: Tally;
  dividends: ReportDividend[];
  dividendsReceived: number;
  dividendsGross: Tally;
  withholding: Tally;
  interest: number;
  interestCount: number;
};

export type ReportNote = { code: string; count?: number; of?: number; list?: string };

export type AnnualReport = {
  year: number;
  sections: ReportSection[];
  /** Whether the data has any dividend or interest at all, in any year. */
  hasDividends: boolean;
  hasInterest: boolean;
  notes: ReportNote[];
};

const yearOf = (iso: string | null): number | null => (iso ? Number(iso.slice(0, 4)) : null);
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const names = (xs: { ticker: string }[]) => [...new Set(xs.map((x) => x.ticker))].join(", ");

function partial(values: (number | null | undefined)[]): Tally {
  const known = values.filter((v): v is number => v != null);
  return { total: sum(known), known: known.length, of: values.length };
}

const add = (a: Tally, b: Tally): Tally => ({
  total: a.total + b.total,
  known: a.known + b.known,
  of: a.of + b.of,
});

export const tradeFees = (s: ReportSection): Tally => add(s.saleFees, s.purchaseFees);

/** Years with something to report, latest first. */
export function reportYears(data: ReportData): number[] {
  const years = new Set<number>();
  for (const t of data.transactions) if (t.sellShares) years.add(yearOf(t.sellDate) ?? 0);
  for (const x of [...data.dividends, ...data.interests]) years.add(yearOf(x.date) ?? 0);
  years.delete(0);
  return [...years].sort((a, b) => b - a);
}

export function computeAnnualReport(
  data: ReportData,
  year: number,
  opts: {
    thisYear?: number;
    /** Sales the user took out, by position among the year's sales. */
    excluded?: Set<number>;
    /** What the source already knows it left out. */
    notes?: ReportNote[];
  } = {},
): AnnualReport {
  const rows = dedupeTransactions(data.transactions);
  const all = disposalsFrom(rows);
  const sales = all
    .filter((d) => yearOf(d.sellDate) === year)
    .filter((_, i) => !opts.excluded?.has(i))
    .sort((a, b) => a.sellDate!.localeCompare(b.sellDate!));
  const dividends = data.dividends
    .filter((d) => yearOf(d.date) === year)
    .sort((a, b) => a.date!.localeCompare(b.date!));
  const interests = data.interests.filter((i) => yearOf(i.date) === year);
  const bought = rows.filter((t) => t.shares > 0 && yearOf(t.buyDate) === year);
  const divCurrency = (d: Dividend) => d.currency || BOOK_CURRENCY;

  const currencies = new Set([
    ...sales.map((d) => d.currency),
    ...dividends.map(divCurrency),
    ...interests.map(() => BOOK_CURRENCY),
    ...bought.map(currencyOf),
  ]);

  const sections = [...currencies].sort().map((currency): ReportSection => {
    const disposals = sales.filter((d) => d.currency === currency);
    const known = disposals.filter((d) => d.gain != null);
    const gains = sum(known.map((d) => Math.max(0, d.gain!)));
    const losses = sum(known.map((d) => Math.min(0, d.gain!)));
    const divs = dividends
      .filter((d) => divCurrency(d) === currency)
      .map((d): ReportDividend => {
        const withholding = d.withholding ?? null;
        return {
          ticker: normalizeTicker(d.ticker),
          date: d.date!,
          received: d.amount,
          gross: d.gross ?? (withholding == null ? null : d.amount + withholding),
          withholding,
        };
      });
    const ints = currency === BOOK_CURRENCY ? interests : [];
    return {
      currency,
      disposals,
      proceeds: sum(known.map((d) => d.proceeds ?? 0)),
      cost: sum(known.map((d) => d.cost ?? 0)),
      gains,
      losses,
      net: gains + losses,
      saleFees: partial(disposals.map((d) => d.sellFees)),
      purchaseFees: partial(bought.filter((t) => currencyOf(t) === currency).map((t) => t.buyFees)),
      dividends: divs,
      dividendsReceived: sum(divs.map((d) => d.received)),
      dividendsGross: partial(divs.map((d) => d.gross)),
      withholding: partial(divs.map((d) => d.withholding)),
      interest: sum(ints.map((i) => i.amount)),
      interestCount: ints.length,
    };
  });

  const notes: ReportNote[] = [...(opts.notes ?? [])];
  const note = (code: string, xs: { ticker: string }[]) => {
    if (xs.length > 0) notes.push({ code, count: xs.length, list: names(xs) });
  };
  note("unknownCost", sales.filter((d) => d.basis === "unknown"));
  note("recordedCost", sales.filter((d) => d.basis === "recorded"));
  note("differs", sales.filter((d) => d.recordedGain != null));
  note("yearOnly", sales.filter((d) => d.yearOnly));
  const undated =
    all.filter((d) => !d.sellDate).length +
    [...data.dividends, ...data.interests].filter((x) => !x.date).length;
  if (undated > 0) notes.push({ code: "undated", count: undated });

  const fees = sections.map(tradeFees).reduce(add, partial([]));
  if (fees.known < fees.of) notes.push({ code: "fees", count: fees.known, of: fees.of });
  const tax = sections.map((s) => s.withholding).reduce(add, partial([]));
  if (tax.known < tax.of) notes.push({ code: "withholding", count: tax.known, of: tax.of });
  if (data.dividends.length === 0) notes.push({ code: "noDividends" });
  if (
    dividends.some((d) => !d.currency) &&
    data.transactions.some((t) => currencyOf(t) !== BOOK_CURRENCY)
  )
    notes.push({ code: "dividendsInEuros" });
  if (sections.length > 1) notes.push({ code: "currencies", list: sections.map((s) => s.currency).join(", ") });
  if (year === opts.thisYear) notes.push({ code: "inProgress" });

  return {
    year,
    sections,
    hasDividends: data.dividends.length > 0,
    hasInterest: data.interests.length > 0,
    notes,
  };
}
