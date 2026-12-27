import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getPerformance,
  refreshHistoricalPrices,
  type YearReturn,
} from "@/lib/api";
import { Count } from "@/components/Count";
import { MeterBar } from "@/components/MeterBar";
import { useArrived } from "@/hooks/useMotion";
import { formatMoney, formatPct, type Currency } from "@/lib/currency";
import type { SinceInception, YearlyBreakdown } from "@/lib/performance";

type ValueState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "needs-backfill" }
  | { kind: "empty"; reason?: string }
  | { kind: "ready"; years: YearReturn[]; firstYear: number | null };

function toneClass(n: number): string {
  return n > 0 ? "text-emerald-700" : n < 0 ? "text-rose-600" : "text-slate-900";
}

export function PerformanceCard({
  userId,
  since,
  yearly,
  currency,
}: {
  userId: string;
  since: SinceInception;
  yearly: YearlyBreakdown[];
  currency: Currency;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState<ValueState>({ kind: "loading" });
  const [backfilling, setBackfilling] = useState(false);
  const root = useRef<HTMLElement>(null);
  const arrived = useArrived(root);

  const load = useCallback(async () => {
    setValue({ kind: "loading" });
    try {
      const res = await getPerformance(userId);
      if (!res.ok) {
        setValue({ kind: "empty", reason: res.reason });
        return;
      }
      if (!res.ready) {
        if (res.reason?.includes("historical_prices table")) {
          setValue({ kind: "needs-backfill" });
        } else {
          setValue({ kind: "empty", reason: res.reason });
        }
        return;
      }
      setValue({
        kind: "ready",
        years: res.years ?? [],
        firstYear: res.firstYear ?? null,
      });
    } catch (e) {
      setValue({ kind: "error", message: (e as Error).message });
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleBackfill = useCallback(async () => {
    if (backfilling) return;
    setBackfilling(true);
    try {
      await refreshHistoricalPrices(userId);
      await load();
    } catch (e) {
      setValue({ kind: "error", message: (e as Error).message });
    } finally {
      setBackfilling(false);
    }
  }, [userId, backfilling, load]);

  const valueByYear = useMemo(() => {
    const m = new Map<number, YearReturn>();
    if (value.kind === "ready") for (const y of value.years) m.set(y.year, y);
    return m;
  }, [value]);

  // Union of years from the exact (frontend) and value-based (backend) sources.
  const allYears = useMemo(() => {
    const set = new Set<number>();
    for (const y of yearly) set.add(y.year);
    for (const y of valueByYear.keys()) set.add(y);
    return [...set].sort((a, b) => b - a);
  }, [yearly, valueByYear]);

  const exactByYear = useMemo(() => {
    const m = new Map<number, YearlyBreakdown>();
    for (const y of yearly) m.set(y.year, y);
    return m;
  }, [yearly]);

  const money = (v: number) => formatMoney(v, currency);
  const parts = [
    { label: t("performance.unrealized"), value: since.unrealized },
    { label: t("performance.realized"), value: since.realized },
    { label: t("performance.dividends"), value: since.dividends },
    { label: t("performance.interests"), value: since.interests },
  ];
  const biggestPart = Math.max(...parts.map((p) => Math.abs(p.value)), 1);
  const partsFall = parts.some((p) => p.value < 0);
  const returns = [...valueByYear.values()].flatMap((y) => (y.returnPct != null ? [y.returnPct] : []));
  const biggestReturn = Math.max(...returns.map(Math.abs), 0.0001);
  const yearsFall = returns.some((v) => v < 0);

  return (
    <section ref={root} className="card overflow-hidden">
      <h2 className="section-title">{t("performance.title")}</h2>

      {/* ---- Since inception ---- */}
      <div className="mt-5 grid gap-x-12 gap-y-8 lg:grid-cols-2">
        <div>
          <p className="text-sm text-slate-600">{t("performance.totalGain")}</p>
          <p className={`mt-1 font-display text-4xl font-semibold tabular-nums tracking-tight sm:text-5xl ${toneClass(since.totalGain)}`}>
            <Count value={since.totalGain} format={money} />
          </p>
          <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5">
            {since.returnPct != null && (
              <Mini label={t("performance.totalReturn")} value={formatPct(since.returnPct)} tone={since.returnPct} />
            )}
            {since.irr != null && (
              <Mini
                label={`${t("performance.irr")} ⓘ`}
                hint={t("performance.irrHint")}
                value={formatPct(since.irr)}
                tone={since.irr}
              />
            )}
            <Mini label={t("performance.netInvested")} value={money(since.netInvested)} />
            <Mini label={t("performance.currentValue")} value={money(since.currentValue)} />
          </dl>
        </div>
        <div>
          <p className="text-sm text-slate-600">{t("motion.gainMade")}</p>
          <dl className="mt-3 space-y-4">
            {parts.map((p) => (
              <div key={p.label}>
                <div className="mb-1.5 flex items-baseline justify-between gap-4">
                  <dt className="text-sm text-slate-800">{p.label}</dt>
                  <dd className={`font-semibold tabular-nums ${p.value < 0 ? "text-rose-600" : "text-slate-900"}`}>
                    {money(p.value)}
                  </dd>
                </div>
                <MeterBar on={arrived} ratio={p.value / biggestPart} twoSided={partsFall} />
              </div>
            ))}
          </dl>
        </div>
      </div>
      <p className="mt-5 text-xs leading-relaxed text-slate-500">{t("performance.sinceHint")}</p>

      {/* ---- Per year ---- */}
      <div className="mt-8 border-t border-[#e0d2b8] pt-6">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-lg font-semibold text-slate-900">
            {t("performance.byYear")}
          </h3>
          {value.kind === "ready" && value.firstYear != null && (
            <span className="text-xs text-slate-400">
              {t("performance.valueWindow", { year: value.firstYear })}
            </span>
          )}
        </div>

        {value.kind === "needs-backfill" && (
          <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="mb-2">{t("performance.needsBackfill")}</p>
            <button
              onClick={() => void handleBackfill()}
              disabled={backfilling}
              className="btn-primary text-sm px-4 py-2"
            >
              {backfilling ? t("analytics.backfilling") : t("analytics.runBackfill")}
            </button>
          </div>
        )}
        {value.kind === "error" && (
          <p className="mb-3 text-xs text-rose-600">
            {t("performance.valueError")}: {value.message}
          </p>
        )}

        {allYears.length === 0 ? (
          <p className="text-sm text-slate-500">{t("performance.noYears")}</p>
        ) : (
          <div className="overflow-x-auto"><table className="table-base tabular-nums">
            <thead>
              <tr>
                <th>{t("performance.yearCol")}</th>
                <th className="w-1/3 max-sm:hidden" />
                <th className="text-right">{t("performance.returnCol")}</th>
                <th className="text-right">{t("performance.valueGainCol")}</th>
                <th className="text-right">{t("performance.realizedCol")}</th>
              </tr>
            </thead>
            <tbody>
              {allYears.map((year) => {
                const v = valueByYear.get(year);
                const ex = exactByYear.get(year);
                return (
                  <tr key={year}>
                    <td className="font-medium">
                      {year}
                      {v?.partial && (
                        <span className="ml-1 text-xs text-slate-500">
                          {t("performance.ytd")}
                        </span>
                      )}
                    </td>
                    <td className="max-sm:hidden">
                      {v?.returnPct != null && (
                        <MeterBar on={arrived} ratio={v.returnPct / biggestReturn} twoSided={yearsFall} />
                      )}
                    </td>
                    <td className={`text-right font-semibold ${v?.returnPct != null ? toneClass(v.returnPct) : ""}`}>
                      {v?.returnPct != null ? formatPct(v.returnPct) : "—"}
                    </td>
                    <td className={`text-right ${v ? toneClass(v.gain) : ""}`}>
                      {v ? formatMoney(v.gain, currency) : "—"}
                    </td>
                    <td className={`text-right ${ex ? toneClass(ex.total) : ""}`}>
                      {ex ? formatMoney(ex.total, currency) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          {t("performance.byYearHint")}
        </p>
      </div>
    </section>
  );
}

function Mini({ label, value, tone, hint }: { label: string; value: string; tone?: number; hint?: string }) {
  return (
    <div title={hint}>
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className={`mt-0.5 text-lg font-semibold tabular-nums ${tone != null ? toneClass(tone) : "text-slate-900"}`}>{value}</dd>
    </div>
  );
}
