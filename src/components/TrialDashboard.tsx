import { Fragment, useEffect, useMemo, useState } from "react";
import { LocaleLink } from "@/components/LocaleLink";

import { useTranslation } from "react-i18next";
import { aggregatePositions } from "@/lib/excel-parser";
import { transactionsIn } from "@/lib/txn-currency";
import { buildPositionRow } from "@/lib/money";
import { NativeAwarePrice } from "@/components/NativePrice";
import { convert, formatMoney, formatPct, type Currency } from "@/lib/currency";
import { useDisplayCurrency } from "@/lib/preferences";
import { getSotpQuotes, getLiveCompany, splitAdjusted, type SotpLiveQuote, type LiveCompany } from "@/lib/api";
import { AllocationBar } from "@/components/AllocationBar";
import { Count, Tick } from "@/components/Count";
import { PageBand, PageBody } from "@/components/PageBand";
import { holdingColor } from "@/lib/palette";
import { ScenarioValuation } from "@/components/ScenarioValuation";
import { Stat, StatCell, StatStrip } from "@/components/StatStrip";
import { PortfolioReading } from "@/components/PortfolioReading";
import { SignalBadges } from "@/components/SignalBadges";
import { useHoldingSignals } from "@/hooks/useHoldingSignals";
import { SplitNotices } from "@/components/SplitNotices";
import { CompanyLogo } from "@/components/CompanyLogo";
import { AddHoldingForm } from "@/components/AddHoldingForm";
import { dividendIncome, totalIncome } from "@/lib/dividend-income";
import {
  canUndoTrial,
  clearTrial,
  getTrial,
  removeTrialHolding,
  trialIsStored,
  undoTrial,
  TRIAL_EVENT,
  TRIAL_MAX_POSITIONS,
} from "@/lib/trial";

// Yahoo FX symbols fetched alongside the tickers so we can express every row in
// one display currency (cost basis is EUR; live prices are in each ticker's
// quote currency). Reuses the same `?live=` batch endpoint as SoTP.
const FX_TICKERS = ["EURUSD=X", "GBPUSD=X", "CHFUSD=X"];

// The dashboard without an account: up to TRIAL_MAX_POSITIONS positions kept in
// this browser, with live prices, P&L and weights, plus the 6 valuation models
// per holding. Analytics / performance / evolution need an account (they work
// on server-side history).
export function TrialDashboard() {
  const { t } = useTranslation();
  const { currency } = useDisplayCurrency();
  const [trial, setTrial] = useState(getTrial);
  const stored = trial.transactions;
  const [focus, setFocus] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // The trial keeps what the user wrote; today's shares are worked out here.
  const [split, setSplit] = useState<Awaited<ReturnType<typeof splitAdjusted>> | null>(null);
  const txns = split?.rows ?? stored;
  const [quotes, setQuotes] = useState<Record<string, SotpLiveQuote>>({});
  const [fxRates, setFxRates] = useState<Record<string, number>>({});
  const [expanded, setExpanded] = useState<string | null>(null);

  // React to edits made in this tab (add, remove, undo) and in other ones.
  useEffect(() => {
    const h = () => setTrial(getTrial());
    window.addEventListener(TRIAL_EVENT, h);
    window.addEventListener("storage", h);
    return () => {
      window.removeEventListener(TRIAL_EVENT, h);
      window.removeEventListener("storage", h);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setSplit(null);
    void splitAdjusted(stored).then((r) => !cancelled && setSplit(r));
    return () => {
      cancelled = true;
    };
  }, [stored]);

  const positions = useMemo(
    () => aggregatePositions(transactionsIn(txns, "EUR", fxRates)).filter((p) => p.isOpen),
    [txns, fxRates],
  );
  const realized = useMemo(
    () =>
      aggregatePositions(transactionsIn(txns, currency, fxRates)).reduce(
        (s, p) => s + p.realizedPL,
        0,
      ),
    [txns, currency, fxRates],
  );
  // Only the dividends written in the file, as in the account's dashboard.
  const dividends = useMemo(
    () =>
      totalIncome(
        dividendIncome({
          auto: [],
          recorded: trial.dividends,
          hasRecorded: true,
          currency,
          fxRates,
        }).rows,
      ),
    [trial.dividends, currency, fxRates],
  );

  const tickerKey = useMemo(
    () => positions.map((p) => p.ticker.toUpperCase()).sort().join(","),
    [positions],
  );

  useEffect(() => {
    if (!tickerKey) {
      setQuotes({});
      return;
    }
    let cancelled = false;
    getSotpQuotes([...tickerKey.split(","), ...FX_TICKERS])
      .then((map) => {
        if (cancelled) return;
        const fx: Record<string, number> = {};
        for (const s of FX_TICKERS) {
          const q = map[s];
          if (q?.price != null) fx[s.slice(0, 3)] = q.price; // e.g. EUR → USD price
        }
        setFxRates(fx);
        setQuotes(map);
      })
      .catch(() => {
        if (!cancelled) setQuotes({});
      });
    return () => {
      cancelled = true;
    };
  }, [tickerKey]);

  const rows = useMemo(() => {
    return positions.map((p) => {
      const q = quotes[p.ticker.toUpperCase()];
      // Cost basis is EUR (dollar purchases come through transactionsIn); the live quote is in
      // the ticker's own currency. buildPositionRow brings both into the
      // display currency once and keeps the native quote for the cell.
      const money = buildPositionRow({
        ticker: p.ticker,
        shares: p.shares,
        avgCost: p.avgCost,
        totalCost: p.totalCost,
        quote: q?.price != null ? { price: q.price, currency: q.currency } : null,
        displayCurrency: currency,
        fxRates,
      });
      // The cost is in the book currency whatever else happens, so a row that
      // can't be priced is still carried at cost in the totals.
      const costDisp = money.cost ?? convert(p.totalCost, "EUR", currency, fxRates);
      return { p, money, costDisp, mvDisp: money.marketValue, pl: money.pl, plPct: money.plPct };
    });
  }, [positions, quotes, fxRates, currency]);

  const signals = useHoldingSignals(tickerKey);
  const readingHoldings = useMemo(
    () => rows.map((r) => ({ ticker: r.p.ticker.toUpperCase(), value: r.mvDisp, cost: r.costDisp })),
    [rows],
  );

  const totalCost = rows.reduce((s, r) => s + r.costDisp, 0);
  const totalMv = rows.reduce((s, r) => s + (r.mvDisp ?? r.costDisp), 0);
  const totalPl = totalMv - totalCost;
  const fmt = (v: number | null) => formatMoney(v, currency);
  const byValue = [...rows].sort((a, b) => (b.mvDisp ?? b.costDisp) - (a.mvDisp ?? a.costDisp));
  const holdings = byValue
    .map((r) => ({ ticker: r.p.ticker, value: r.mvDisp ?? r.costDisp }))
    .map((h, i) => ({ ...h, weight: totalMv > 0 ? h.value / totalMv : 0, color: holdingColor(i) }));

  return (
    <>
      <PageBand
        title={t("trial.title")}
        lead={<p>{t(stored.length === 0 ? "trial.empty" : trialIsStored() ? "trial.stored" : "trial.notStored", { max: TRIAL_MAX_POSITIONS })}</p>}
        aside={
          stored.length > 0 && (
            <div className="flex flex-wrap gap-3 lg:justify-end">
              <button onClick={() => setAdding((v) => !v)} aria-expanded={adding} className="btn-primary px-5 py-2.5">
                {t(adding ? "trial.closeForm" : "trial.emptyCta")}
              </button>
              <button onClick={() => clearTrial()} className="btn-dark px-5 py-2.5">
                {t("trial.reset")}
              </button>
            </div>
          )
        }
      >
        {stored.length === 0 ? (
          <div className="mt-8 flex flex-wrap gap-3">
            <LocaleLink to="/upload" className="btn-primary px-6 py-3 text-base">
              {t("trial.emptyCta")}
            </LocaleLink>
            <LocaleLink to="/explore" className="btn-dark px-6 py-3 text-base">
              {t("home.ctaTry")}
            </LocaleLink>
          </div>
        ) : (
          <StatStrip className="mt-10" label={t("dashboard.totalValue")} value={<Count value={totalMv} format={fmt} />}>
            <Stat label={t("dashboard.totalCost")} value={<Count value={totalCost} format={fmt} />} />
            <Stat
              label={t("dashboard.totalPL")}
              value={<Count value={totalPl} format={fmt} />}
              tone={totalPl >= 0 ? "pos" : "neg"}
            />
            {realized !== 0 && (
              <Stat
                label={t("dashboard.realizedPL")}
                value={<Count value={realized} format={fmt} />}
                tone={realized > 0 ? "pos" : "neg"}
              />
            )}
            {dividends > 0 && (
              <Stat label={t("dashboard.dividends")} value={<Count value={dividends} format={fmt} />} />
            )}
            <StatCell label={t("trial.used", { count: positions.length, max: TRIAL_MAX_POSITIONS })}>
              <span aria-hidden="true" className="mt-3 block h-2 max-w-40 overflow-hidden rounded-full bg-white/15">
                <span
                  className="block h-full rounded-full bg-brand-500 transition-[width] duration-500"
                  style={{ width: `${Math.min(100, (positions.length / TRIAL_MAX_POSITIONS) * 100)}%` }}
                />
              </span>
            </StatCell>
          </StatStrip>
        )}
      </PageBand>
      {stored.length > 0 && (
      <PageBody className="space-y-8">
      {canUndoTrial() && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-brand-200 bg-brand-50/70 px-4 py-2.5 text-sm text-slate-700">
          <span>{t("trial.changed")}</span>
          <button onClick={undoTrial} className="font-medium text-brand-700 underline underline-offset-2">
            {t("dashboard.deconstruct.undo")}
          </button>
        </div>
      )}

      {trial.dropped.length > 0 && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          {t("trial.dropped", { count: trial.dropped.length, list: trial.dropped.join(", ") })}
        </p>
      )}

      {adding && (
        <div className="unfold">
          <AddHoldingForm userId="" onAdded={() => setAdding(false)} />
        </div>
      )}

          <SplitNotices adjusted={split?.adjusted ?? []} unclear={split?.unclear ?? []} />

          {/* Positions */}
          <section className="card">
            <h2 className="section-title mb-5">{t("dashboard.positions")}</h2>
            <AllocationBar holdings={holdings} currency={currency} focus={focus} onFocus={setFocus} onOpen={setExpanded} />
            <div className="-mx-5 overflow-x-auto px-5 sm:-mx-7 sm:px-7">
            <table className="table-base tabular-nums">
              <thead>
                <tr>
                  <th>{t("dashboard.headers.ticker")}</th>
                  <th className="text-right max-sm:hidden">{t("dashboard.headers.shares")}</th>
                  <th className="text-right max-sm:hidden">{t("dashboard.headers.currentPrice")}</th>
                  <th className="text-right">{t("dashboard.headers.marketValue")}</th>
                  <th className="text-right max-sm:hidden">{t("dashboard.headers.weight")}</th>
                  <th className="text-right max-sm:hidden">{t("dashboard.headers.pl")}</th>
                  <th className="text-right">{t("dashboard.headers.plPct")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {byValue.map((r) => {
                  const isOpen = expanded === r.p.ticker;
                  return (
                    <Fragment key={r.p.ticker}>
                      <tr
                        className={`transition-colors ${focus === r.p.ticker ? "bg-[#faf3e6]" : ""}`}
                        onPointerEnter={() => setFocus(r.p.ticker)}
                        onPointerLeave={() => setFocus(null)}
                      >
                        <td>
                          <span className="flex items-center gap-2">
                            <span
                              aria-hidden="true"
                              className="h-6 w-1 rounded-full"
                              style={{ background: holdings.find((h) => h.ticker === r.p.ticker)?.color }}
                            />
                            <CompanyLogo ticker={r.p.ticker} size={24} />
                            <span className="font-medium text-slate-800">
                              {r.p.ticker}
                              <SignalBadges signals={signals.byTicker[r.p.ticker.toUpperCase()]} />
                            </span>
                          </span>
                        </td>
                        <td className="text-right max-sm:hidden">
                          {Number(r.p.shares.toFixed(4)).toLocaleString()}
                        </td>
                        <td className="text-right max-sm:hidden">
                          <NativeAwarePrice row={r.money} display={currency} />
                        </td>
                        <td className="text-right font-medium">
                          <Tick value={r.mvDisp} context={currency}>
                            {fmt(r.mvDisp)}
                          </Tick>
                        </td>
                        <td className="text-right text-slate-600 max-sm:hidden">
                          {totalMv > 0 ? formatPct((r.mvDisp ?? r.costDisp) / totalMv) : "—"}
                        </td>
                        <td
                          className={`text-right max-sm:hidden ${
                            r.pl == null ? "" : r.pl >= 0 ? "text-emerald-700" : "text-rose-600"
                          }`}
                        >
                          {fmt(r.pl)}
                        </td>
                        <td
                          className={`text-right ${
                            r.plPct == null ? "" : r.plPct >= 0 ? "text-emerald-700" : "text-rose-600"
                          }`}
                        >
                          {formatPct(r.plPct)}
                        </td>
                        <td className="whitespace-nowrap text-right">
                          <button
                            className="py-1.5 text-sm font-medium text-brand-700 hover:underline"
                            aria-expanded={isOpen}
                            onClick={() => setExpanded(isOpen ? null : r.p.ticker)}
                          >
                            <span className="max-sm:sr-only">{t("valuation.title")}</span>
                            <span aria-hidden="true"> {isOpen ? "▲" : "▾"}</span>
                          </button>
                          <button
                            onClick={() => removeTrialHolding(r.p.ticker)}
                            aria-label={t("trial.remove", { ticker: r.p.ticker })}
                            title={t("trial.remove", { ticker: r.p.ticker })}
                            className="ml-1 rounded px-2 py-1.5 text-slate-500 hover:text-rose-600 sm:ml-3"
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td colSpan={8} className="bg-slate-50/50 px-3 py-4">
                            <TrialValuation
                              ticker={r.p.ticker}
                              shares={r.p.shares}
                              avgCostEur={r.p.avgCost}
                              currency={currency}
                              fxRates={fxRates}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            </div>
          </section>

          <PortfolioReading holdings={readingHoldings} signals={signals} currency={currency} />

          {/* What this portfolio can already be used for, without an account. */}
          <div className="grid gap-8 sm:grid-cols-3">
            {(["xray", "taxes", "report"] as const).map((k) => (
              <LocaleLink
                key={k}
                to={{ xray: "/radiografia", taxes: "/taxes", report: "/informe-fiscal-anual" }[k]}
                className="group block border-t-2 border-slate-900 pt-4"
              >
                <span className="arrow-link font-display text-xl font-semibold text-slate-900 group-hover:text-brand-700">{t(`trial.next.${k}`)}</span>
                <span className="mt-1 block text-sm text-slate-600">{t(`trial.next.${k}Desc`)}</span>
              </LocaleLink>
            ))}
          </div>

          <div className="cta flex flex-wrap items-center gap-x-10 gap-y-6">
            <p className="!mt-0 min-w-0 flex-1 basis-80 text-lg leading-relaxed text-white">{t("trial.banner")}</p>
            <LocaleLink to="/auth/sign-in?next=/dashboard" className="btn-primary shrink-0 px-6 py-3 text-base">
              {t("trial.signUp")}
            </LocaleLink>
          </div>
      </PageBody>
      )}
    </>
  );
}

// Fetches live fundamentals for the ticker (same path as Explore) so the
// valuation models auto-fill, then renders the ephemeral valuation panel.
function TrialValuation({
  ticker,
  shares,
  avgCostEur,
  currency,
  fxRates,
}: {
  ticker: string;
  shares: number;
  avgCostEur: number;
  currency: Currency;
  fxRates: Record<string, number>;
}) {
  const { t } = useTranslation();
  const [company, setCompany] = useState<LiveCompany | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getLiveCompany(ticker)
      .then((c) => {
        if (!cancelled) setCompany(c);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ticker]);

  if (loading) return <p className="text-xs text-slate-400">{t("explore.loading")}</p>;
  if (!company) return <p className="text-xs text-slate-400">{t("explore.notFound")}</p>;

  return (
    <ScenarioValuation
      userId=""
      ticker={ticker}
      shares={shares}
      avgCostEur={avgCostEur}
      currentPrice={company.price}
      quoteCurrency={company.quoteCurrency ?? company.currency ?? currency}
      fundamentals={company.fundamentals}
      totalPortfolioValueEur={0}
      displayCurrency={currency}
      fxRates={fxRates}
    />
  );
}
