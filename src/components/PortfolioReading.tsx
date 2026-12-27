import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CompanyLogo } from "@/components/CompanyLogo";
import { useFigures } from "@/hooks/useFigures";
import type { SignalsState } from "@/hooks/useHoldingSignals";
import { formatMoney, type Currency } from "@/lib/currency";
import {
  readPortfolio,
  type Mover,
  type ReadingHolding,
  type SignalRow,
  type Tally,
} from "@/lib/portfolio-reading";
import { distance, ratingVerdict, trendVerdict } from "@/lib/signals";

const CHIPS = 8;

export function PortfolioReading({
  holdings,
  signals,
  currency,
}: {
  /** Open positions, in the display currency. */
  holdings: ReadingHolding[];
  signals: SignalsState;
  currency: Currency;
}) {
  const { t } = useTranslation();
  const { share, signed, times, years } = useFigures();
  const [showAll, setShowAll] = useState(false);
  const reading = useMemo(() => readPortfolio(holdings, signals.byTicker), [holdings, signals.byTicker]);
  const { rows, rating, trend, spread, gains, losses } = reading;
  const loading = signals.done < signals.total;

  const belowRating = rows.flatMap((r) =>
    r.signals.rating && ratingVerdict(r.signals.rating) === "below"
      ? [{ ticker: r.ticker, d: distance(r.signals.rating.now, r.signals.rating.average) }]
      : [],
  );
  const belowTrend = rows.flatMap((r) =>
    r.signals.trend && trendVerdict(r.signals.trend) === "below"
      ? [{ ticker: r.ticker, d: distance(r.signals.trend.price, r.signals.trend.average) }]
      : [],
  );
  const skewed = rows.filter((r) => r.signals.rating && ratingVerdict(r.signals.rating) === "skewed");
  const shortest = Math.min(...rows.flatMap((r) => (r.signals.rating ? [r.signals.rating.years] : [])));
  const missing = loading ? [] : holdings.filter((h) => !rows.some((r) => r.ticker === h.ticker)).map((h) => h.ticker);
  const known = (key: string) => key !== "Unknown";

  return (
    <section className="card space-y-7">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="section-title">{t("reading.title")}</h2>
        {loading && (
          <p className="text-xs tabular-nums text-slate-500" aria-live="polite">
            {t("reading.progress", { done: signals.done, total: signals.total })}
          </p>
        )}
      </header>

      <div className="grid gap-8 lg:grid-cols-2">
        <Notice
          title={t("reading.ratingTitle")}
          tally={rating}
          items={belowRating}
          sentence={(n) => t("reading.ratingBelow", n)}
          none={t(rating.measured > 0 ? "reading.ratingNone" : "reading.ratingEmpty")}
          loading={loading}
        />
        <Notice
          title={t("reading.trendTitle")}
          tally={trend}
          items={belowTrend}
          sentence={(n) => t("reading.trendBelow", n)}
          none={t(trend.measured > 0 ? "reading.trendNone" : "reading.trendEmpty")}
          loading={loading}
        />
      </div>

      {rows.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-expanded={showAll}
            className="text-sm font-medium text-brand-700 underline underline-offset-2"
          >
            {t(showAll ? "reading.hideAll" : "reading.showAll")}
          </button>
          {showAll && <SignalsTable rows={rows} />}
          <div className="mt-3 max-w-3xl space-y-1 text-sm text-slate-600">
            <p>{t("reading.note")}</p>
            {skewed.length > 0 && (
              <p>
                {t("reading.skewed", {
                  count: skewed.length,
                  list: skewed
                    .map((r) => `${r.ticker} (${times(r.signals.rating!.now)})`)
                    .join(", "),
                })}
              </p>
            )}
            {shortest < 4.5 && <p>{t("reading.shortHistory", { years: years(shortest) })}</p>}
          </div>
        </div>
      )}

      {missing.length > 0 && (
        <p className="text-sm text-slate-600">
          {t("reading.missing", { list: missing.join(", ") })}{" "}
          {signals.failed > 0 && (
            <button type="button" onClick={signals.retry} className="font-medium text-brand-700 underline underline-offset-2">
              {t("dashboard.retry")}
            </button>
          )}
        </p>
      )}

      {spread && !loading && (
        <div className="grid gap-8 border-t border-[#ece0cb] pt-6 md:grid-cols-3">
          <Block title={t("reading.weightTitle")}>
            <dl className="space-y-1.5 text-sm">
              <Line
                label={t("reading.biggest", {
                  name: (spread.lookedThrough ? spread.companies[0]?.name : spread.weights[0]?.ticker) ?? "—",
                })}
                value={share(spread.concentration.top1)}
              />
              <Line label={t("reading.top3")} value={share(spread.concentration.top3)} />
              <Line
                label={t("reading.effective")}
                value={`${spread.lookedThrough ? "≥ " : ""}${times(spread.concentration.effectiveN)}`}
              />
            </dl>
            <p className="mt-2 text-sm text-slate-600">
              {t(spread.lookedThrough ? "reading.effectiveNoteFunds" : "reading.effectiveNote")}
            </p>
          </Block>
          <Block title={t("reading.sectorTitle")}>
            {spread.sectors ? (
              <Bars
                items={spread.sectors.map((s) => ({
                  label: t(`xray.sectors.${s.key}`, { defaultValue: s.key }),
                  weight: s.weight,
                }))}
              />
            ) : (
              <p className="text-sm text-slate-500">{t("reading.sectorEmpty")}</p>
            )}
            {spread.sectors && spread.sectorCoverage < 0.95 && (
              <p className="mt-2 text-sm text-slate-600">
                {t("xray.coverage", { pct: share(spread.sectorCoverage) })}
              </p>
            )}
          </Block>
          <Block title={t("reading.regionTitle")}>
            <Bars
              items={[
                ...spread.regions.filter((r) => known(r.key)),
                ...spread.regions.filter((r) => !known(r.key)),
              ].map((r) => ({ label: t(`xray.regions.${r.key}`), weight: r.weight }))}
            />
          </Block>
        </div>
      )}

      {gains.length + losses.length > 0 && (
        <div className="grid gap-8 border-t border-[#ece0cb] pt-6 md:grid-cols-2">
          <Block title={t("reading.gainsTitle")}>
            <Movers movers={gains} currency={currency} none={t("reading.gainsNone")} />
          </Block>
          <Block title={t("reading.lossesTitle")}>
            <Movers movers={losses} currency={currency} none={t("reading.lossesNone")} />
          </Block>
          <p className="text-sm text-slate-600 md:col-span-2">
            {t("reading.moversNote", { example: signed(0.01) })}
          </p>
        </div>
      )}
    </section>
  );
}

function Notice({
  title,
  tally,
  items,
  sentence,
  none,
  loading,
}: {
  title: string;
  tally: Tally;
  items: { ticker: string; d: number }[];
  sentence: (n: { count: number; all: number; weight: string }) => string;
  none: string;
  loading: boolean;
}) {
  const { t } = useTranslation();
  const { share, signed } = useFigures();
  return (
    <div>
      <h3 className="font-semibold text-slate-900">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-1 text-slate-600">{loading ? t("reading.looking") : none}</p>
      ) : (
        <>
          <p className="mt-1 text-slate-700">
            {sentence({ count: tally.below, all: tally.measured, weight: share(tally.weight) })}
          </p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {items.slice(0, CHIPS).map((i) => (
              <li
                key={i.ticker}
                className="flex items-center gap-1.5 rounded-full border border-[#e0d2b8] bg-[#faf3e6] py-1 pl-1.5 pr-2.5 text-sm"
              >
                <CompanyLogo ticker={i.ticker} size={18} />
                <span className="font-medium text-slate-800">{i.ticker}</span>
                <span className="tabular-nums text-[#6b5636]">{signed(i.d)}</span>
              </li>
            ))}
            {items.length > CHIPS && (
              <li className="self-center text-sm text-slate-500">
                {t("reading.more", { count: items.length - CHIPS })}
              </li>
            )}
          </ul>
        </>
      )}
    </div>
  );
}

function SignalsTable({ rows }: { rows: SignalRow[] }) {
  const { t } = useTranslation();
  const { share, signed, times, years } = useFigures();
  const tone = (below: boolean) => (below ? "font-semibold text-brand-700" : "text-slate-500");
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="table-base max-sm:[&_td]:px-1.5 max-sm:[&_th]:px-1.5">
        <thead>
          <tr>
            <th>{t("dashboard.headers.ticker")}</th>
            <th className="text-right max-sm:hidden">{t("dashboard.headers.weight")}</th>
            <th className="text-right">{t("reading.colNow")}</th>
            <th className="text-right">{t("reading.colAverage")}</th>
            <th className="text-right max-sm:hidden">{t("reading.colMedian")}</th>
            <th className="text-right">{t("reading.colRatingDiff")}</th>
            <th className="text-right">{t("reading.colTrendDiff")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ ticker, weight, signals: { rating, trend } }) => (
            <tr key={ticker}>
              <td className="font-medium">{ticker}</td>
              <td className="text-right tabular-nums text-slate-500 max-sm:hidden">{share(weight)}</td>
              <td className="text-right tabular-nums">{rating ? times(rating.now) : "—"}</td>
              <td className="whitespace-nowrap text-right tabular-nums">
                {rating ? times(rating.average) : "—"}
                {rating && rating.years < 4.5 && (
                  <span className="ml-1 text-sm text-slate-600 max-sm:hidden">
                    {t("reading.overYears", { years: years(rating.years) })}
                  </span>
                )}
              </td>
              <td className="text-right tabular-nums max-sm:hidden">{rating ? times(rating.median) : "—"}</td>
              <td className={`text-right tabular-nums ${tone(!!rating && ratingVerdict(rating) === "below")}`}>
                {rating ? signed(distance(rating.now, rating.average)) : "—"}
              </td>
              <td className={`text-right tabular-nums ${tone(!!trend && trendVerdict(trend) === "below")}`}>
                {trend ? signed(distance(trend.price, trend.average)) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 font-semibold text-slate-900">{title}</h3>
      {children}
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0 text-slate-600">{label}</dt>
      <dd className="font-semibold tabular-nums text-slate-900">{value}</dd>
    </div>
  );
}

function Bars({ items }: { items: { label: string; weight: number }[] }) {
  const { share } = useFigures();
  return (
    <ul className="space-y-2">
      {items.slice(0, 4).map((i) => (
        <li key={i.label} className="text-sm">
          <span className="flex justify-between gap-3">
            <span className="text-slate-600">{i.label}</span>
            <span className="tabular-nums text-slate-900">{share(i.weight)}</span>
          </span>
          <span aria-hidden className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[#ece0cb]">
            <span className="block h-full rounded-full bg-brand-600" style={{ width: `${i.weight * 100}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Movers({ movers, currency, none }: { movers: Mover[]; currency: Currency; none: string }) {
  const { points } = useFigures();
  if (movers.length === 0) return <p className="text-sm text-slate-500">{none}</p>;
  return (
    <ul className="divide-y divide-[#f4ebda]">
      {movers.map((m) => (
        <li key={m.ticker} className="flex items-center gap-2 py-1.5 text-sm">
          <CompanyLogo ticker={m.ticker} size={20} />
          <span className="font-medium text-slate-800">{m.ticker}</span>
          <span className={`ml-auto tabular-nums ${m.pl > 0 ? "text-emerald-700" : "text-rose-600"}`}>
            {formatMoney(m.pl, currency)}
          </span>
          <span className="w-16 text-right tabular-nums text-slate-500">{points(m.points)}</span>
        </li>
      ))}
    </ul>
  );
}
