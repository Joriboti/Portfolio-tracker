import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageBand, PageBody } from "@/components/PageBand";
import { useTranslation } from "react-i18next";
import {
  aggregatePositions,
  withCurrency,
  type ParsedWorkbook,
} from "@/lib/excel-parser";
import { acceptDisclaimer, hasAcceptedDisclaimer } from "./disclaimer";
import {
  importPortfolio,
  refreshPrices,
  refreshHistoricalPrices,
  resolveTickers,
} from "@/lib/api";
import { runPriceRefresh } from "@/lib/price-refresh";
import { usePhases, type ImportPhase } from "@/lib/phases";
import { ImportProgress } from "@/components/ImportProgress";
import { BrokerConnections } from "@/components/BrokerConnections";
import { BrokerFiles } from "@/components/BrokerFiles";
import { AddHoldingForm } from "@/components/AddHoldingForm";
import { HowToPrepareExcel } from "@/components/HowToPrepareExcel";
import { FifoCalculator } from "@/components/FifoCalculator";
import { useUser } from "@/hooks/useUser";
import { useDisplayCurrency } from "@/lib/preferences";
import { SUPPORTED_CURRENCIES, formatMoney } from "@/lib/currency";
import { capTrial, hasTrial, setTrialFromFile, TRIAL_MAX_POSITIONS } from "@/lib/trial";
import { SPREADSHEET_ACCEPT } from "@/lib/sheet-link";
import { readPortfolioFile } from "@/lib/read-file";
import { SheetLinkImport } from "@/components/SheetLinkImport";

// The import runs through `seq`, one status machine for the whole thing:
//   file picked   → parsing → (preview, user confirms)
//   confirmed     → uploading → resolving → fetching → computing → done
// Each phase stays on screen at least 400ms; on failure the panel stays with
// what failed and a retry that resumes at the failed phase (the import itself
// is a full replace, so resuming from "uploading" is safe too).
const IMPORT_ORDER: ImportPhase[] = ["uploading", "resolving", "fetching", "computing"];

/** "€120.00 + $35.10": nothing is converted before the import. */
function totalsByCurrency(rows: { amount: number; currency?: string | null }[]): string {
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.currency || "EUR", (totals.get(r.currency || "EUR") ?? 0) + r.amount);
  return [...totals].map(([currency, total]) => formatMoney(total, currency)).join(" + ");
}

function UploadInner() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useUser();
  const { currency: displayCurrency } = useDisplayCurrency();
  const [parsed, setParsed] = useState<ParsedWorkbook | null>(null);
  const [status, seq] = usePhases<ImportPhase>(400);
  const [unresolvedNote, setUnresolvedNote] = useState<string | null>(null);
  // Tickers the resolving phase could not match — kept across a retry that
  // resumes at "fetching", so we don't ask Yahoo to quote them anyway.
  const unresolvedRef = useRef<Set<string>>(new Set());
  const [accepted, setAccepted] = useState(hasAcceptedDisclaimer);
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Without an account: what won't fit, and whether something is replaced.
  const dropped = useMemo(() => (parsed && !user ? capTrial(parsed).dropped : []), [parsed, user]);
  const replaces = parsed != null && !user && hasTrial();

  if (!accepted) {
    return (
      <>
        <PageBand title={t("upload.title")} lead={!user && <p>{t("trial.uploadHint", { max: TRIAL_MAX_POSITIONS })}</p>} overlap />
        <PageBody overlap>
          <section className="card unfold">
            <h2 className="section-title">{t("disclaimer.title")}</h2>
            <div className="mt-4 max-w-2xl space-y-3 leading-relaxed text-slate-700">
              <p>{t("disclaimer.p1")}</p>
              <p>{t("disclaimer.p2")}</p>
              <p>{t("disclaimer.p3")}</p>
            </div>
            <button
              onClick={() => {
                acceptDisclaimer();
                setAccepted(true);
                window.scrollTo(0, 0);
              }}
              className="btn-primary mt-6 px-6 py-3 text-base"
            >
              {t("disclaimer.ack")}
            </button>
          </section>
        </PageBody>
      </>
    );
  }

  async function handleFile(file: File) {
    setParsed(null);
    setUnresolvedNote(null);
    const run = seq.start();
    const stale = () => seq.current.run !== run;
    try {
      await seq.enter("parsing");
      // Let the panel paint before the (synchronous) parse takes the thread.
      await new Promise((r) => setTimeout(r, 0));
      const buffer = await file.arrayBuffer();
      const result = await readPortfolioFile(buffer, { fallbackCurrency: displayCurrency });
      if (stale()) return;
      if (result.transactions.length === 0) {
        await seq.fail("parsing", t(result.notices.some((n) => n.code === "noCost") ? "upload.errors.noCost" : "upload.errors.noSheets"));
        return;
      }
      await seq.reset();
      setParsed(result);
    } catch {
      if (stale()) return;
      await seq.fail("parsing", t("upload.errors.parseFailed"));
    }
  }

  async function runImport(from: ImportPhase = "uploading") {
    if (!parsed) return;
    const run = seq.start();
    const stale = () => seq.current.run !== run;

    // No account: it stays in this browser, up to TRIAL_MAX_POSITIONS open
    // positions, and goes straight to the dashboard — no DB write.
    if (!user) {
      await seq.enter("computing");
      setTrialFromFile(parsed);
      await seq.enter("done");
      await seq.settle();
      if (!stale()) navigate("/dashboard");
      return;
    }

    const startAt = Math.max(0, IMPORT_ORDER.indexOf(from));
    let phase: ImportPhase = from;
    try {
      const tickers = Array.from(new Set(parsed.transactions.map((tx) => tx.ticker)));

      if (startAt <= 0) {
        phase = "uploading";
        await seq.enter(phase);
        await importPortfolio(user.id, {
          transactions: parsed.transactions,
          dividends: parsed.dividends,
          interests: parsed.interests,
          wealth: parsed.wealth,
        });
        if (stale()) return;
      }

      if (startAt <= 1) {
        phase = "resolving";
        await seq.enter(phase);
        const { unresolved } = await resolveTickers(user.id, tickers);
        if (stale()) return;
        unresolvedRef.current = new Set(unresolved.map((u) => u.ticker));
        setUnresolvedNote(
          unresolved.length > 0
            ? t("upload.unresolvedNote", {
                count: unresolved.length,
                list: unresolved.map((u) => u.ticker).join(", "),
              })
            : null,
        );
      }

      if (startAt <= 2) {
        phase = "fetching";
        const quotable = tickers.filter((tk) => !unresolvedRef.current.has(tk));
        await seq.enter(phase, { done: 0, total: quotable.length });
        // Weekly history for the charts: in parallel and not waited for. The
        // dashboard renders without it and the weekly cron catches up.
        void refreshHistoricalPrices(user.id).catch(() => {});
        const outcome = await runPriceRefresh({
          tickers: quotable,
          fetchChunk: (symbols, { fx }) => refreshPrices(user.id, { symbols, fx }),
          onProgress: ({ done, total }) => seq.progress(done, total),
        });
        if (stale()) return;
        // Every chunk failed → nothing was priced; that's a real failure. A
        // partial failure is left to the dashboard, which has its own retry.
        if (outcome.total > 0 && outcome.failed.length === outcome.total) {
          throw new Error(outcome.errors[0] ?? t("common.error"));
        }
      }

      phase = "computing";
      await seq.enter(phase);
      aggregatePositions(parsed.transactions);
      await seq.enter("done");
      await seq.settle();
      if (!stale()) navigate("/dashboard");
    } catch (e) {
      if (stale()) return;
      await seq.fail(phase, (e as Error).message);
    }
  }

  function retry() {
    if (status.phase !== "error" || !status.error) return;
    if (status.error.phase === "parsing") {
      // Nothing to resume: back to the drop zone, and open the picker.
      void seq.reset().then(() => inputRef.current?.click());
      return;
    }
    void runImport(status.error.phase);
  }

  function cancel() {
    void seq.reset();
    setParsed(null);
    setUnresolvedNote(null);
  }

  const uniqueTickers = parsed
    ? new Set(parsed.transactions.map((t) => t.ticker)).size
    : 0;
  const idle = status.phase === "idle";
  const parseFailed = status.phase === "error" && status.error?.phase === "parsing";

  return (
    <>
      <PageBand title={t("upload.title")} lead={!user && <p>{t("trial.uploadHint", { max: TRIAL_MAX_POSITIONS })}</p>} overlap />
      <PageBody overlap>
      {/* Subsection 1 — search a ticker and add positions one by one. */}
      <AddHoldingForm userId={user?.id ?? ""} onAdded={() => navigate("/dashboard")} />

      <BrokerConnections userId={user?.id ?? null} />

      {/* Subsection 2 — build/import from an Excel: upload + how-to + FIFO. */}
      <section className="mt-12 space-y-5">
        <div>
          <h2 className="section-title">{t("upload.sectionExcel")}</h2>
          <p className="mt-2 max-w-2xl text-slate-600">{t("upload.sectionExcelHint")}</p>
        </div>

        {/* The file input outlives the drop zone so a parse-error retry can reopen it. */}
        <input
          ref={inputRef}
          type="file"
          accept={SPREADSHEET_ACCEPT}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void handleFile(f);
          }}
        />

        {!parsed && idle && (
          <>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) void handleFile(f);
              }}
              className={`group flex w-full flex-col items-center rounded-xl border-2 border-dashed px-5 py-12 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                over ? "border-brand-500 bg-brand-50" : "border-[#cdb893] bg-[#fffdf8] hover:border-brand-500 hover:bg-brand-50/50"
              }`}
            >
              <svg
                viewBox="0 0 48 48"
                aria-hidden="true"
                className={`h-12 w-12 text-brand-600 transition-transform duration-300 ease-out motion-reduce:transform-none ${
                  over ? "-translate-y-2" : "group-hover:-translate-y-1"
                }`}
              >
                <path d="M24 32V10m-9 9 9-9 9 9M8 30v8h32v-8" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="mt-4 font-display text-xl font-semibold text-slate-900">{t("upload.drop")}</span>
              <span className="mt-2 text-sm text-slate-600">{t("upload.supports")}</span>
            </button>
            <SheetLinkImport onFile={handleFile} />
            <BrokerFiles />
          </>
        )}

        {/* One panel for every phase; mounted for the whole run, never swapped. */}
        {!idle && (
          <>
            <ImportProgress
              state={status}
              skeletonRows={uniqueTickers || 6}
              onRetry={retry}
              retryLabel={parseFailed ? t("upload.chooseAnother") : t("upload.retry")}
              note={unresolvedNote}
            />
            {/* A bad sheet can be swapped for another link without going back. */}
            {parseFailed && <SheetLinkImport onFile={handleFile} />}
            {status.phase === "error" && !parseFailed && (
              <button onClick={cancel} className="btn-ghost">
                {t("upload.cancel")}
              </button>
            )}
          </>
        )}

        {parsed && idle && (
          <section className="card">
            <h2 className="section-title">{t("upload.previewTitle")}</h2>
            <p className="text-sm text-slate-600 mt-1">
              {t("upload.summary", {
                count: parsed.transactions.length,
                tickers: uniqueTickers,
              })}
            </p>
            {parsed.dividends.length > 0 && (
              <p className="text-sm text-slate-600 mt-1">
                {t("upload.dividendsFound", {
                  count: parsed.dividends.length,
                  total: totalsByCurrency(parsed.dividends),
                })}
              </p>
            )}
            {parsed.currency.code ? (
              <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
                <label className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                  {t("upload.currency.label")}
                  <select
                    value={parsed.currency.code}
                    onChange={(e) => setParsed(withCurrency(parsed, e.target.value))}
                    className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm font-normal"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="mt-1 text-xs text-slate-600">
                  {t(parsed.currency.source === "file" ? "upload.currency.fromFile" : "upload.currency.assumed")}
                </p>
                {parsed.currency.code !== "EUR" &&
                  [...parsed.dividends, ...parsed.interests, ...parsed.wealth].some((r) => !("currency" in r) || !r.currency) && (
                    <p className="mt-1 text-xs text-amber-800">{t("upload.currency.incomeInEur")}</p>
                  )}
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-600">{t("upload.currency.mixed")}</p>
            )}
            {(parsed.notices.length > 0 || dropped.length > 0 || replaces) && (
              <ul className="mt-3 list-inside list-disc text-xs text-amber-800">
                {parsed.notices.map((n, i) => (
                  <li key={i}>{t(`upload.notices.${n.code}`, { n: n.count, list: n.list })}</li>
                ))}
                {dropped.length > 0 && (
                  <li>
                    {t("upload.notices.trialCap", {
                      max: TRIAL_MAX_POSITIONS,
                      count: dropped.length,
                      list: dropped.join(", "),
                    })}
                  </li>
                )}
                {replaces && <li>{t("upload.notices.trialReplaces")}</li>}
              </ul>
            )}
            {parsed.warnings.length > 0 && (
              <ul className="mt-3 text-xs text-amber-800 list-disc list-inside">
                {parsed.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}

            {parsed.excluded.length > 0 && (
              <div className="mt-4 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm">
                <p className="font-medium text-sky-900">
                  {t("upload.excludedTitle", { count: parsed.excluded.length })}
                </p>
                <p className="mt-1 text-xs text-sky-800">
                  {t("upload.excludedHint")}
                </p>
                <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-sky-900 sm:grid-cols-3">
                  {parsed.excluded.map((e, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <span
                        className="inline-block h-3 w-3 rounded-sm border border-sky-300"
                        style={{ backgroundColor: `#${e.color}` }}
                      />
                      <span className="font-medium">{e.ticker}</span>
                      <span className="text-sky-700/70">
                        ({e.portfolio} · row {e.row})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-4 max-h-72 overflow-auto rounded-md border border-slate-200">
              <table className="table-base">
                <thead className="bg-slate-50 sticky top-0">
                  <tr>
                    <th>{t("upload.preview.ticker")}</th>
                    <th>{t("upload.preview.shares")}</th>
                    <th>{t("upload.preview.buyPrice")}</th>
                    <th>{t("upload.preview.buyDate")}</th>
                    <th>{t("upload.preview.sellShares")}</th>
                    <th>{t("upload.preview.sellPrice")}</th>
                    <th>{t("upload.preview.sellDate")}</th>
                  </tr>
                </thead>
                <tbody>
                  {parsed.transactions.slice(0, 50).map((t, i) => (
                    <tr key={i}>
                      <td className="font-medium">{t.ticker}</td>
                      <td>{t.shares || "—"}</td>
                      <td>{t.buyPrice?.toFixed(2) ?? "—"}</td>
                      <td>{t.buyDate ?? "—"}</td>
                      <td>{t.sellShares ?? "—"}</td>
                      <td>{t.sellPrice?.toFixed(2) ?? "—"}</td>
                      <td>{t.sellDate ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex gap-3">
              <button onClick={() => void runImport()} className="btn-primary">
                {t("upload.confirm")}
              </button>
              <button onClick={cancel} className="btn-ghost">
                {t("upload.cancel")}
              </button>
            </div>
          </section>
        )}

        {/* How to prepare the Excel — folded here from its old standalone page. */}
        <details className="card group">
          <summary className="flex cursor-pointer items-center justify-between font-display text-lg font-semibold text-slate-900 marker:content-none">
            {t("upload.howToToggle")}
            <span className="text-slate-400 transition-transform group-open:rotate-180">
              ▾
            </span>
          </summary>
          <div className="mt-4">
            <HowToPrepareExcel />
          </div>
        </details>

        {/* FIFO realized-result calculator to help fill the "Resultat" column. */}
        <div>
          <h3 className="section-title mb-4 mt-12">{t("fifo.title")}</h3>
          <FifoCalculator />
        </div>
      </section>
      </PageBody>
    </>
  );
}

export function UploadPage() {
  return <UploadInner />;
}
