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
import { ScenarioValuation } from "@/components/ScenarioValuation";
import { Stat, StatStrip } from "@/components/StatStrip";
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

  const totalCost = rows.reduce((s, r) => s + r.costDisp, 0);
  const totalMv = rows.reduce((s, r) => s + (r.mvDisp ?? r.costDisp), 0);
  const totalPl = totalMv - totalCost;
  const fmt = (v: number | null) => formatMoney(v, currency);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{t("trial.title")}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {t(trialIsStored() ? "trial.stored" : "trial.notStored")}
          </p>
        </div>
        {stored.length > 0 && (
          <div className="flex items-center gap-4">
            <button onClick={() => clearTrial()} className="text-xs text-slate-500 hover:text-rose-600">
              {t("trial.reset")}
            </button>
            <button
              onClick={() => setAdding((v) => !v)}
              aria-expanded={adding}
              className="btn-primary px-3 py-1.5 text-xs"
            >
              {t(adding ? "trial.closeForm" : "trial.emptyCta")}
            </button>
          </div>
        )}
      </header>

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

      {adding && stored.length > 0 && <AddHoldingForm userId="" onAdded={() => setAdding(false)} />}

      {stored.length === 0 ? (
        <div className="card border-dashed text-center">
          <p className="text-slate-600">{t("trial.empty", { max: TRIAL_MAX_POSITIONS })}</p>
          <div className="mt-4 flex justify-center gap-3">
            <LocaleLink to="/upload" className="btn-primary">
              {t("trial.emptyCta")}
            </LocaleLink>
            <LocaleLink to="/explore" className="btn-ghost">
              {t("home.ctaTry")}
            </LocaleLink>
          </div>
        </div>
      ) : (
        <>
          <SplitNotices adjusted={split?.adjusted ?? []} unclear={split?.unclear ?? []} />

          {/* Summary */}
          <StatStrip label={t("dashboard.totalValue")} value={fmt(totalMv)}>
            <Stat label={t("dashboard.totalCost")} value={fmt(totalCost)} />
            <Stat
              label={t("dashboard.totalPL")}
              value={fmt(totalPl)}
              tone={totalPl >= 0 ? "pos" : "neg"}
            />
            {realized !== 0 && (
              <Stat
                label={t("dashboard.realizedPL")}
                value={fmt(realized)}
                tone={realized > 0 ? "pos" : realized < 0 ? "neg" : undefined}
              />
            )}
            {dividends > 0 && <Stat label={t("dashboard.dividends")} value={fmt(dividends)} />}
          </StatStrip>

          {/* Positions */}
          <div className="card overflow-x-auto">
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <h2 className="text-lg font-medium text-slate-900">{t("dashboard.positions")}</h2>
              <span className="ml-auto text-xs tabular-nums text-slate-500">
                {t("trial.used", { count: positions.length, max: TRIAL_MAX_POSITIONS })}
              </span>
              <span aria-hidden="true" className="h-1.5 w-28 overflow-hidden rounded-full bg-[#ece0cb]">
                <span
                  className="block h-full rounded-full bg-brand-600 transition-[width] duration-500"
                  style={{ width: `${Math.min(100, (positions.length / TRIAL_MAX_POSITIONS) * 100)}%` }}
                />
              </span>
            </div>
            <table className="table-base min-w-[720px]">
              <thead>
                <tr>
                  <th>{t("dashboard.headers.ticker")}</th>
                  <th className="text-right">{t("dashboard.headers.shares")}</th>
                  <th className="text-right">{t("dashboard.headers.currentPrice")}</th>
                  <th className="text-right">{t("dashboard.headers.marketValue")}</th>
                  <th className="text-right">{t("dashboard.headers.weight")}</th>
                  <th className="text-right">{t("dashboard.headers.pl")}</th>
                  <th className="text-right">{t("dashboard.headers.plPct")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const isOpen = expanded === r.p.ticker;
                  return (
                    <Fragment key={r.p.ticker}>
                      <tr className="border-t border-slate-100">
                        <td>
                          <span className="flex items-center gap-2">
                            <CompanyLogo ticker={r.p.ticker} size={22} />
                            <span className="font-medium text-slate-800">{r.p.ticker}</span>
                          </span>
                        </td>
                        <td className="text-right tabular-nums">
                          {Number(r.p.shares.toFixed(4)).toLocaleString()}
                        </td>
                        <td className="text-right tabular-nums">
                          <NativeAwarePrice row={r.money} display={currency} />
                        </td>
                        <td className="text-right tabular-nums">{fmt(r.mvDisp)}</td>
                        <td className="text-right tabular-nums text-slate-500">
                          {totalMv > 0 ? formatPct((r.mvDisp ?? r.costDisp) / totalMv) : "—"}
                        </td>
                        <td
                          className={`text-right tabular-nums ${
                            r.pl == null ? "" : r.pl >= 0 ? "text-emerald-600" : "text-rose-600"
                          }`}
                        >
                          {fmt(r.pl)}
                        </td>
                        <td
                          className={`text-right tabular-nums ${
                            r.plPct == null ? "" : r.plPct >= 0 ? "text-emerald-600" : "text-rose-600"
                          }`}
                        >
                          {formatPct(r.plPct)}
                        </td>
                        <td className="whitespace-nowrap text-right">
                          <button
                            className="text-xs font-medium text-brand-700 hover:underline"
                            onClick={() => setExpanded(isOpen ? null : r.p.ticker)}
                          >
                            {isOpen ? t("valuation.title") + " ▲" : t("valuation.title") + " ▾"}
                          </button>
                          <button
                            onClick={() => removeTrialHolding(r.p.ticker)}
                            aria-label={t("trial.remove", { ticker: r.p.ticker })}
                            title={t("trial.remove", { ticker: r.p.ticker })}
                            className="ml-3 rounded px-1.5 text-slate-400 hover:text-rose-600"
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

          {/* What this portfolio can already be used for, without an account. */}
          <div className="grid gap-4 sm:grid-cols-2">
            {(["xray", "taxes"] as const).map((k) => (
              <LocaleLink
                key={k}
                to={k === "xray" ? "/radiografia" : "/taxes"}
                className="card block transition-colors hover:border-brand-500"
              >
                <span className="font-medium text-slate-900">{t(`trial.next.${k}`)} →</span>
                <span className="mt-1 block text-sm text-slate-600">{t(`trial.next.${k}Desc`)}</span>
              </LocaleLink>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-brand-50/70 px-4 py-3">
            <p className="min-w-0 flex-1 basis-72 text-sm text-slate-700">{t("trial.banner")}</p>
            <LocaleLink
              to="/auth/sign-in?next=/dashboard"
              className="btn-primary shrink-0 px-3 py-1.5 text-xs"
            >
              {t("trial.signUp")}
            </LocaleLink>
          </div>
        </>
      )}
    </div>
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
