import { useMemo, useRef, useState } from "react";
import i18next from "i18next";
import { useTranslation } from "react-i18next";
import { numberLocale } from "@/lib/money";
import { formatMoney, formatPct, type Currency } from "@/lib/currency";
import type { DividendIncome } from "@/lib/dividend-income";
import { Count } from "@/components/Count";
import { useArrived } from "@/hooks/useMotion";
import { CompanyLogo } from "@/components/CompanyLogo";

// Dividend income card: what the portfolio pays, from the same list of
// dividends the rest of the dashboard adds up (src/lib/dividend-income.ts).
// Shows trailing-12-month income + portfolio yield, an income-per-year bar
// chart and who paid, in the last 12 months or in the year you press.

export function DividendsCard({
  income,
  totalValue,
  currency,
  ratesLoaded,
}: {
  /** In the display currency, full history including closed names. */
  income: DividendIncome;
  /** Current portfolio market value in the display currency (for the yield). */
  totalValue: number;
  currency: Currency;
  /** False until exchange rates arrive: a missing one is not news before that. */
  ratesLoaded: boolean;
}) {
  const { t } = useTranslation();
  const events = income.rows;
  // The year whose payers are listed; null = the last 12 months.
  const [picked, setPicked] = useState<number | null>(null);

  const stats = useMemo(() => {
    const now = Date.now();
    const yearAgo = now - 365 * 24 * 3600 * 1000;
    let allTime = 0;
    let ttm = 0;
    const byYear = new Map<number, number>();
    const ttmByTicker = new Map<string, number>();
    const allByTicker = new Map<string, number>();
    const byYearTicker = new Map<number, Map<string, number>>();
    for (const e of events) {
      if (!Number.isFinite(e.amount)) continue;
      allTime += e.amount;
      allByTicker.set(e.ticker, (allByTicker.get(e.ticker) ?? 0) + e.amount);
      if (!e.date) continue;
      const ts = Date.parse(e.date);
      if (!Number.isFinite(ts)) continue;
      const y = new Date(ts).getFullYear();
      byYear.set(y, (byYear.get(y) ?? 0) + e.amount);
      const payers = byYearTicker.get(y) ?? new Map<string, number>();
      payers.set(e.ticker, (payers.get(e.ticker) ?? 0) + e.amount);
      byYearTicker.set(y, payers);
      if (ts >= yearAgo && ts <= now) {
        ttm += e.amount;
        ttmByTicker.set(e.ticker, (ttmByTicker.get(e.ticker) ?? 0) + e.amount);
      }
    }
    // Per-ticker breakdown: trailing 12 months when there is recent income,
    // otherwise the all-time totals (so old imports still show something).
    const usingTtm = ttm > 0;
    const listed = (picked != null && byYearTicker.get(picked)) || (usingTtm ? ttmByTicker : allByTicker);
    const perTicker = [...listed.entries()]
      .map(([ticker, amount]) => ({ ticker, amount }))
      .sort((a, b) => b.amount - a.amount);
    const perTickerTotal = perTicker.reduce((s, r) => s + r.amount, 0);
    const years = [...byYear.entries()]
      .map(([year, amount]) => ({ year, amount }))
      .sort((a, b) => a.year - b.year);
    return { allTime, ttm, years, perTicker, perTickerTotal, usingTtm };
  }, [events, picked]);

  if (events.length === 0 || stats.allTime <= 0) return null;

  const fmt = (v: number) => formatMoney(v, currency);
  const yieldOnValue = totalValue > 0 && stats.ttm > 0 ? stats.ttm / totalValue : null;

  return (
    <section className="card">
      <h2 className="section-title">
        {t(income.source === "estimate" ? "dividends.titleEstimated" : "dividends.title")}
      </h2>

      <dl className="mt-5 grid grid-cols-2 gap-x-8 gap-y-5 border-b border-[#e0d2b8] pb-6 sm:flex sm:gap-x-14">
        <div>
          <dt className="text-sm text-slate-600">{t("dividends.ttm")}</dt>
          <dd className="mt-1 font-display text-3xl font-semibold tabular-nums tracking-tight text-slate-900">
            <Count value={stats.ttm} format={fmt} />
          </dd>
        </div>
        <div>
          <dt className="text-sm text-slate-600">{t("dividends.yield")}</dt>
          <dd className="mt-1 font-display text-3xl font-semibold tabular-nums tracking-tight text-slate-900">
            {yieldOnValue != null ? formatPct(yieldOnValue) : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-slate-600">
            {t(income.source === "estimate" ? "dividends.allTimeEstimated" : "dividends.allTime")}
          </dt>
          <dd className="mt-1 font-display text-3xl font-semibold tabular-nums tracking-tight text-slate-900">
            <Count value={stats.allTime} format={fmt} />
          </dd>
        </div>
      </dl>

      <div className="mt-6 grid grid-cols-1 gap-x-12 gap-y-8 lg:grid-cols-2">
        {stats.years.length > 0 && (
          <div>
            <p className="flex flex-wrap justify-between gap-x-4 text-sm text-slate-600">
              <span className="font-semibold text-slate-900">{t("dividends.byYear")}</span>
              {t("motion.yearHint")}
            </p>
            <YearBars years={stats.years} currency={currency} picked={picked} onPick={setPicked} />
          </div>
        )}

        <div>
          <p className="text-sm font-semibold text-slate-900">
            {picked != null
              ? t("motion.inYear", { year: picked })
              : stats.usingTtm
                ? t("dividends.byTicker")
                : t("dividends.byTickerAll")}
          </p>
          <ul key={picked ?? "ttm"} className="unfold mt-3">
            {stats.perTicker.slice(0, 8).map((r) => {
              const weight = stats.perTickerTotal > 0 ? r.amount / stats.perTickerTotal : 0;
              return (
                <li key={r.ticker} className="relative flex items-center gap-2.5 border-t border-[#f0e5d1] px-2 py-2 text-sm first:border-t-0">
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-1 left-0 rounded bg-brand-100/70"
                    style={{ width: `${(r.amount / stats.perTicker[0].amount) * 100}%` }}
                  />
                  <span className="relative flex w-full items-center gap-2.5">
                    <CompanyLogo ticker={r.ticker} size={22} />
                    <span className="font-medium text-slate-900">{r.ticker}</span>
                    <span className="ml-auto tabular-nums text-slate-900">{fmt(r.amount)}</span>
                    <span className="w-16 text-right tabular-nums text-slate-600">{formatPct(weight)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          {stats.perTicker.length > 8 && (
            <p className="mt-1 text-xs text-slate-500">
              {t("dividends.more", { count: stats.perTicker.length - 8 })}
            </p>
          )}
        </div>
      </div>

      <div className="mt-6 space-y-1 text-xs text-slate-500">
        <p>{t(income.source === "estimate" ? "dividends.estimateNote" : "dividends.recordedNote")}</p>
        {ratesLoaded && income.noRate.length > 0 && (
          <p className="text-amber-800">
            {t("dividends.noRate", { list: income.noRate.join(", ") })}
          </p>
        )}
      </div>
    </section>
  );
}

/** One column a year, growing as they come into view. A press lists who paid. */
function YearBars({
  years,
  currency,
  picked,
  onPick,
}: {
  years: { year: number; amount: number }[];
  currency: Currency;
  picked: number | null;
  onPick: (year: number | null) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const arrived = useArrived(root);
  const max = Math.max(...years.map((y) => y.amount), 1);
  // Cents don't fit over a narrow column.
  const short = (v: number) =>
    v.toLocaleString(numberLocale(i18next.language), { style: "currency", currency, maximumFractionDigits: 0 });
  return (
    <div ref={root} className="mt-3 flex h-56 gap-1.5 sm:gap-3">
      {years.map((y, i) => (
        <button
          key={y.year}
          type="button"
          aria-pressed={picked === y.year}
          aria-label={`${y.year}: ${formatMoney(y.amount, currency)}`}
          onClick={() => onPick(picked === y.year ? null : y.year)}
          className="group flex min-w-0 max-w-20 flex-1 flex-col rounded text-xs tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <span className="flex min-h-0 flex-1 flex-col justify-end">
            <span className={`mb-1 text-center ${years.length > 8 ? "max-sm:hidden" : ""} text-slate-700`}>{short(y.amount)}</span>
            <span
              className={`origin-bottom rounded-t transition duration-700 ease-out motion-reduce:transition-none ${
                picked === y.year ? "bg-slate-900" : "bg-brand-500 group-hover:bg-brand-600"
              }`}
              style={{
                height: `${(Math.max(y.amount, 0) / max) * 82}%`,
                transform: arrived ? undefined : "scaleY(0)",
                transitionDelay: arrived ? undefined : `${i * 60}ms`,
              }}
            />
          </span>
          <span className={`border-t border-slate-300 pt-1.5 text-center ${picked === y.year ? "font-semibold text-slate-900" : "text-slate-600"}`}>
            {y.year}
          </span>
        </button>
      ))}
    </div>
  );
}
