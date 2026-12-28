import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Choice } from "@/components/Choice";
import { LocaleLink, useLocale } from "@/components/LocaleLink";
import { PageBand, PageBody } from "@/components/PageBand";
import { ReportDownloads } from "@/components/ReportDownloads";
import { Stat, StatStrip } from "@/components/StatStrip";
import { GuideFaqs, faqSchema } from "@/components/tools/ToolGuide";
import { RelatedTools } from "@/components/tools/RelatedTools";
import { useUser } from "@/hooks/useUser";
import { getPortfolio } from "@/lib/api";
import { SUPPORTED_CURRENCIES, formatMoney } from "@/lib/currency";
import { withCurrency, type ParsedWorkbook } from "@/lib/excel-parser";
import { readPortfolioFile } from "@/lib/read-file";
import { ROUTE_SLUGS, localeUrl } from "@/lib/locale";
import { numberLocale } from "@/lib/money";
import { useSeo } from "@/lib/seo";
import { SPREADSHEET_ACCEPT } from "@/lib/sheet-link";
import {
  computeAnnualReport,
  reportYears,
  tradeFees,
  type ReportData,
  type ReportNote,
  type ReportSection,
  type Tally,
} from "@/lib/tax/annual-report";
import { buildReportDoc, cellText, type Cell, type DocTable } from "@/lib/tax/report-doc";
import { SAMPLE_DATA, SAMPLE_YEAR } from "@/lib/tax/sample";
import { getTrial, hasTrial } from "@/lib/trial";

// A year of someone's investments as a document. It opens on a sample, so both
// a visitor and a search engine see what the report is before giving any data.

const FAQ_KEYS = ["file", "countries", "formats", "privacy", "price"] as const;

type Source = {
  data: ReportData;
  notes: ReportNote[];
  sample?: boolean;
  /** A file that doesn't say its currency: the reader has to. */
  file?: ParsedWorkbook;
};

const SAMPLE: Source = { data: SAMPLE_DATA, notes: [], sample: true };

function fromFile(parsed: ParsedWorkbook): Source {
  return {
    data: parsed,
    notes: [
      ...parsed.notices
        // The report itself says which sales have no purchases behind them.
        .filter((n) => n.code !== "missingPurchases")
        .map((n) => ({ ...n, code: `upload.notices.${n.code}` })),
      ...(parsed.excluded.length > 0
        ? [{ code: "excludedRows", list: [...new Set(parsed.excluded.map((e) => e.ticker))].join(", ") }]
        : []),
    ],
    file: parsed.currency.source === "assumed" && parsed.transactions.length > 0 ? parsed : undefined,
  };
}

export function AnnualTaxReportPage() {
  const { t, i18n } = useTranslation();
  const locale = useLocale();
  const numLocale = numberLocale(i18n.language);
  const { user } = useUser();

  const [source, setSource] = useState<Source>(SAMPLE);
  const [year, setYear] = useState(SAMPLE_YEAR);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Read after mounting: the prerendered page knows nothing of this browser.
  const [trial, setTrial] = useState(false);
  useEffect(() => setTrial(hasTrial()), []);

  const years = useMemo(() => reportYears(source.data), [source]);
  const report = useMemo(
    () => computeAnnualReport(source.data, year, { thisYear: new Date().getFullYear(), notes: source.notes }),
    [source, year],
  );
  const doc = useMemo(
    () => buildReportDoc(report, t, numLocale, { sample: source.sample }),
    [report, t, numLocale, source.sample],
  );

  function show(next: Source) {
    const found = reportYears(next.data);
    if (found.length === 0) {
      setError(t("annualReport.source.empty"));
      return;
    }
    setError(null);
    setSource(next);
    setYear(found[0]);
  }

  async function loadPortfolio() {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const p = await getPortfolio(user.id);
      const unclear = p.splits.unclear.map((s) => s.ticker);
      show({ data: p, notes: unclear.length > 0 ? [{ code: "splitsUnclear", list: unclear.join(", ") }] : [] });
    } catch {
      setError(t("annualReport.source.loadError"));
    } finally {
      setLoading(false);
    }
  }

  async function loadFile(file: File) {
    setError(null);
    try {
      show(fromFile(await readPortfolioFile(await file.arrayBuffer())));
    } catch {
      setError(t("annualReport.source.fileError"));
    }
  }

  function loadTrial() {
    const p = getTrial();
    show({ data: p, notes: p.dropped.length > 0 ? [{ code: "dropped", list: p.dropped.join(", ") }] : [] });
  }

  const faqs = useMemo(
    () => FAQ_KEYS.map((k) => ({ q: t(`annualReport.faq.${k}.q`), a: t(`annualReport.faq.${k}.a`) })),
    [t],
  );
  const jsonLd = useMemo(
    () => ({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebApplication",
          name: t("annualReport.h1"),
          description: t("annualReport.seoDesc"),
          applicationCategory: "FinanceApplication",
          operatingSystem: "Web",
          url: localeUrl(ROUTE_SLUGS.annualReport.ca, locale),
          offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
        },
        faqSchema(faqs),
      ],
    }),
    [t, locale, faqs],
  );
  useSeo({ title: t("annualReport.seoTitle"), description: t("annualReport.seoDesc"), jsonLd });

  return (
    <>
      <PageBand
        title={t("annualReport.h1")}
        lead={<p>{t("annualReport.lead")}</p>}
        aside={
          <div className="print:hidden">
            <p className="text-sm text-[#a99e8c]">{t("annualReport.source.label")}</p>
            <div className="mt-3 flex flex-wrap gap-3">
              <input
                ref={fileRef}
                type="file"
                accept={SPREADSHEET_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void loadFile(f);
                  e.target.value = "";
                }}
              />
              <button type="button" onClick={() => fileRef.current?.click()} className="btn-primary px-5 py-2.5">
                {t("annualReport.source.file")}
              </button>
              {user ? (
                <button type="button" onClick={() => void loadPortfolio()} disabled={loading} className="btn-dark px-5 py-2.5">
                  {t("annualReport.source.portfolio")}
                </button>
              ) : (
                <LocaleLink to="/auth/sign-in?next=/annual-tax-report" className="btn-dark px-5 py-2.5">
                  {t("annualReport.source.signIn")}
                </LocaleLink>
              )}
              {trial && (
                <button type="button" onClick={loadTrial} className="btn-dark px-5 py-2.5">
                  {t("annualReport.source.trial")}
                </button>
              )}
            </div>
            <p className="mt-3 text-sm text-[#a99e8c]">{t("annualReport.source.fileHint")}</p>
            {error && (
              <p role="alert" className="mt-3 border-l-2 border-[#ff9a8f] pl-3 text-sm text-[#ff9a8f]">
                {error}
              </p>
            )}
          </div>
        }
      >
        <div className="mt-10 border-t border-white/15 pt-8">
          <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
            <p className="font-medium text-brand-300">
              {t(source.sample ? "annualReport.sampleBanner" : "annualReport.yourData")}
              {!source.sample && (
                <button
                  type="button"
                  onClick={() => show(SAMPLE)}
                  className="ml-4 text-sm font-normal text-[#c9bda9] underline underline-offset-4 hover:text-white print:hidden"
                >
                  {t("annualReport.source.sample")}
                </button>
              )}
            </p>
            {years.length > 1 && (
              <label className="flex items-center gap-3 text-sm text-[#c9bda9]">
                {t("annualReport.yearLabel")}
                <select value={year} onChange={(e) => setYear(Number(e.target.value))} className="field py-2">
                  {years.map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {source.file && (
            <div className="mb-8 max-w-md">
              <p className="mb-2 text-sm text-[#c9bda9]">{t("annualReport.currencyLabel")}</p>
              <Choice
                dark
                label={t("annualReport.currencyLabel")}
                options={SUPPORTED_CURRENCIES.map((c) => ({ value: c as string, text: c }))}
                value={source.file.currency.code}
                onChange={(code) => setSource(fromFile(withCurrency(source.file!, code)))}
              />
            </div>
          )}
          <div className="space-y-12">
            {report.sections.map((s) => (
              <Figures key={s.currency} section={s} year={year} hasDividends={report.hasDividends} locale={numLocale} />
            ))}
          </div>
        </div>
      </PageBand>

      <PageBody>
        <section className="card flex flex-wrap items-center justify-between gap-x-10 gap-y-5 print:hidden">
          <div className="max-w-md">
            <h2 className="section-title">
              {t(source.sample ? "annualReport.download.sampleTitle" : "annualReport.download.title")}
            </h2>
            <p className="mt-1.5 text-slate-600">{t("annualReport.download.hint")}</p>
          </div>
          <ReportDownloads doc={doc} />
        </section>

        {doc.notes.length > 0 && (
          <section className="mt-10 border-l-4 border-amber-500 pl-5">
            <h2 className="section-title">{doc.notesTitle}</h2>
            <ul className="mt-3 max-w-3xl space-y-2 leading-relaxed text-slate-700">
              {doc.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </section>
        )}

        {doc.tables.map((table) => (
          <ReportTable key={table.heading} table={table} locale={numLocale} />
        ))}
        <p className="mt-8 max-w-3xl font-medium leading-relaxed text-slate-900">{doc.disclaimer}</p>

        <div className="guide mt-12">
          <section>
            <h2>{t("annualReport.guide.whatTitle")}</h2>
            <p className="leading-relaxed text-slate-700">{t("annualReport.guide.what")}</p>
          </section>
          <section>
            <h2>{doc.methodTitle}</h2>
            <ul className="list-disc space-y-2 pl-5 leading-relaxed text-slate-700">
              {doc.method.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </section>
          <section>
            <h2>{t("annualReport.guide.missingTitle")}</h2>
            <p className="leading-relaxed text-slate-700">{t("annualReport.guide.missing")}</p>
          </section>
          <section>
            <h2>{t("annualReport.guide.spainTitle")}</h2>
            <p className="leading-relaxed text-slate-700">
              {t("annualReport.guide.spain")}{" "}
              <LocaleLink to="/taxes" className="font-medium text-brand-700 underline underline-offset-2">
                {t("annualReport.guide.spainLink")}
              </LocaleLink>
            </p>
          </section>
          <GuideFaqs title={t("annualReport.faqTitle")} faqs={faqs} />
        </div>

        <section className="cta">
          <h2>{t("annualReport.ctaTitle")}</h2>
          <p>{t("annualReport.ctaBody")}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <LocaleLink to="/upload" className="btn-primary px-5 py-2.5">
              {t("annualReport.ctaPrimary")}
            </LocaleLink>
            <LocaleLink to={ROUTE_SLUGS.fifo.ca} className="btn-ghost px-5 py-2.5">
              {t("annualReport.ctaSecondary")}
            </LocaleLink>
          </div>
        </section>

        <RelatedTools />
      </PageBody>
    </>
  );
}

function Figures({
  section: s,
  year,
  hasDividends,
  locale,
}: {
  section: ReportSection;
  year: number;
  hasDividends: boolean;
  locale: string;
}) {
  const { t } = useTranslation();
  const money = (n: number) => formatMoney(n, s.currency, locale);
  const tally = (x: Tally) => (x.of > 0 && x.known === 0 ? t("annualReport.missing") : money(x.total));
  const missing = t("annualReport.missing");
  return (
    <StatStrip label={t("annualReport.netLabel", { year })} value={money(s.net)}>
      <Stat label={t("annualReport.stats.gains")} value={money(s.gains)} tone="pos" />
      <Stat label={t("annualReport.stats.losses")} value={money(s.losses)} tone="neg" />
      <Stat label={t("annualReport.stats.dividends")} value={hasDividends ? money(s.dividendsReceived) : missing} />
      <Stat label={t("annualReport.stats.withholding")} value={hasDividends ? tally(s.withholding) : missing} />
      <Stat label={t("annualReport.stats.fees")} value={tally(tradeFees(s))} />
    </StatStrip>
  );
}

function tone(c: Cell): string {
  if (typeof c === "string" || !("money" in c) || !c.tone) return "";
  return c.money > 0 ? "text-emerald-700" : c.money < 0 ? "text-rose-700" : "";
}

function ReportTable({ table, locale }: { table: DocTable; locale: string }) {
  const { columns, rows, total } = table;
  const line = (cells: Cell[], key: number | string, strong = false) => (
    <tr key={key} className={strong ? "font-semibold text-slate-900" : ""}>
      {cells.map((c, i) => (
        <td
          key={i}
          className={`${columns[i].right ? "whitespace-nowrap text-right tabular-nums" : ""} ${i === 0 ? "font-medium text-slate-900" : ""} ${tone(c)}`}
        >
          {cellText(c, locale)}
        </td>
      ))}
    </tr>
  );
  return (
    <section className="mt-12">
      <h2 className="section-title">{table.heading}</h2>
      <div className="mt-4 overflow-x-auto">
        <table className="table-base">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.label} className={c.right ? "text-right" : "text-left"}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => line(r, i))}
            {total && line(total, "total", true)}
          </tbody>
        </table>
      </div>
    </section>
  );
}
