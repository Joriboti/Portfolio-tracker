import { useCallback, useEffect, useMemo, useState, type PointerEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  getPortfolioHistory,
  refreshHistoricalPrices,
  type HistoryPoint,
} from "@/lib/api";
import { Choice } from "@/components/Choice";
import { resample } from "@/lib/resample";
import { useTween } from "@/hooks/useMotion";
import { convert, formatMoney, formatPct, type Currency } from "@/lib/currency";

// Weekly portfolio-value vs. net-contributed-capital line chart, on the
// dashboard's dark band. Hand-rolled SVG (the project deliberately has no chart
// library — the distribution pie is a hand-drawn canvas too). Values arrive in EUR from the API and are
// converted to the display currency with the current FX rates, consistent
// with how the dashboard converts its totals.

type BenchPoint = { date: string; value: number };

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "needs-backfill" }
  | { kind: "empty"; reason?: string }
  | {
      kind: "ready";
      series: HistoryPoint[];
      benchmark: BenchPoint[] | null;
      warnings: string[];
    };

/** Every line is redrawn on this many points, so a new period glides into shape. */
const POINTS = 201;

const RANGES = ["6m", "1y", "3y", "all"] as const;
type Range = (typeof RANGES)[number];
const RANGE_MONTHS: Record<Range, number> = { "6m": 6, "1y": 12, "3y": 36, all: Infinity };

/** The points of the last `months`, or all of them when that leaves no line. */
function since<T extends { date: string }>(series: T[], months: number): T[] {
  if (!Number.isFinite(months)) return series;
  const from = new Date(dateToMs(series[series.length - 1].date));
  from.setUTCMonth(from.getUTCMonth() - months);
  const kept = series.filter((p) => dateToMs(p.date) >= from.getTime());
  return kept.length > 1 ? kept : series;
}

function dateToMs(d: string): number {
  return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
}

function formatDateShort(d: string, locale: string): string {
  return new Date(dateToMs(d)).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function HistoryChart({
  userId,
  currency,
  fxRates,
}: {
  userId: string;
  currency: Currency;
  fxRates: Record<string, number>;
}) {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [backfilling, setBackfilling] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [showBenchmark, setShowBenchmark] = useState(true);
  // "value": absolute wealth (€) — contributions push the line up.
  // "pnl": cumulative gain vs. contributed capital (TR-style) — drawdowns
  // show up regardless of new money coming in.
  const [mode, setMode] = useState<"value" | "pnl">("value");
  const [range, setRange] = useState<Range>("all");

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const res = await getPortfolioHistory(userId);
      if (!res.ok) {
        setState({ kind: "empty", reason: res.reason });
        return;
      }
      if (!res.ready || !res.series || res.series.length < 2) {
        if (res.reason?.includes("historical_prices table")) {
          setState({ kind: "needs-backfill" });
        } else {
          setState({ kind: "empty", reason: res.reason });
        }
        return;
      }
      setState({
        kind: "ready",
        series: res.series,
        benchmark: res.benchmark ?? null,
        warnings: res.warnings ?? [],
      });
    } catch (e) {
      setState({ kind: "error", message: (e as Error).message });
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
      setState({ kind: "error", message: (e as Error).message });
    } finally {
      setBackfilling(false);
    }
  }, [userId, backfilling, load]);

  // EUR → display currency, using the same live FX map the dashboard uses.
  const toDisp = useCallback(
    (v: number) => (currency === "EUR" ? v : convert(v, "EUR", currency, fxRates)),
    [currency, fxRates],
  );

  const chart = useMemo(() => {
    if (state.kind !== "ready") return null;
    const series = since(state.series, RANGE_MONTHS[range]);
    const isPnl = mode === "pnl";
    const benchByDate = new Map((state.benchmark ?? []).map((b) => [b.date, b.value]));

    // Main series per mode: wealth in €, or cumulative gain (can be < 0).
    const main = series.map((p) => toDisp(isPnl ? p.pnl : p.value));
    const capital = series.map((p) => toDisp(p.netCapital));
    // The index can start later or miss a week; carry the last figure across.
    let seen = series.map((p) => benchByDate.get(p.date)).find((v) => v != null) ?? 0;
    const bench = series.map((p) => toDisp((seen = benchByDate.get(p.date) ?? seen)));

    const inView = isPnl ? main : [...main, ...capital, ...(showBenchmark ? bench : [])];
    let yMin = isPnl ? Math.min(0, ...main) : 0;
    let yMax = Math.max(0, ...inView);
    // A short period of a portfolio years old is a flat line against zero:
    // start the scale just under the figures instead.
    if (range !== "all" && !isPnl) yMin = Math.max(0, Math.min(...inView) * 0.92);
    if (yMax <= yMin) return null;
    const yPad = (yMax - yMin) * 0.06;
    yMax += yPad;
    if (yMin < 0) yMin -= yPad;

    const yTicks: number[] = [];
    const step = niceStep((yMax - yMin) / 4);
    for (let v = Math.ceil(yMin / step) * step; v < yMax; v += step) {
      if (v > yMin && v !== 0) yTicks.push(v);
    }

    const n = Math.min(5, series.length);
    const xTicks = Array.from({ length: n }, (_, i) => {
      const at = Math.round((i * (series.length - 1)) / Math.max(n - 1, 1));
      return {
        at: at / (series.length - 1),
        label: new Date(dateToMs(series[at].date)).toLocaleDateString(i18n.language, {
          month: "short",
          year: "2-digit",
          timeZone: "UTC",
        }),
      };
    });

    return { series, main, capital, bench, benchByDate, isPnl, yMin, yMax, yTicks, xTicks };
  }, [state, toDisp, i18n.language, showBenchmark, mode, range]);

  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <h2 className="font-display text-2xl font-semibold tracking-tight text-[#f3ead9]">{t("history.title")}</h2>
        {state.kind === "ready" && (
          <div className="flex w-full flex-wrap gap-3 sm:w-auto">
            <div className="grow sm:w-60">
              <Choice
                dark
                label={t("history.title")}
                value={mode}
                onChange={setMode}
                options={[
                  { value: "value", text: t("history.modeValue") },
                  { value: "pnl", text: t("history.modePnl") },
                ]}
              />
            </div>
            <div className="grow sm:w-64">
              <Choice
                dark
                label={t("motion.range")}
                value={range}
                onChange={(r) => {
                  setHover(null);
                  setRange(r);
                }}
                options={RANGES.map((r) => ({ value: r, text: t(`motion.ranges.${r}`) }))}
              />
            </div>
          </div>
        )}
      </div>

      {state.kind === "loading" && (
        <p className="flex h-80 items-center justify-center text-sm text-[#a99e8c]">{t("common.loading")}</p>
      )}

      {state.kind === "error" && (
        <p className="py-6 text-sm text-[#ff9a8f]">
          {t("history.error")}: {state.message}
        </p>
      )}

      {state.kind === "needs-backfill" && (
        <div className="mt-4 rounded-xl border border-white/15 p-5 text-sm text-[#c9bda9]">
          <p className="mb-3 max-w-xl">{t("history.needsBackfill")}</p>
          <button onClick={() => void handleBackfill()} disabled={backfilling} className="btn-primary">
            {backfilling ? t("analytics.backfilling") : t("analytics.runBackfill")}
          </button>
        </div>
      )}

      {state.kind === "empty" && <p className="py-8 text-sm text-[#a99e8c]">{t("history.empty")}</p>}

      {state.kind === "ready" && chart && (
        <>
          {state.warnings.length > 0 && (
            <p className="mt-4 rounded-lg border border-[#e8b45a]/40 px-3 py-2 text-xs text-[#f0c987]">
              {state.warnings.includes("fx-history-missing") ? t("history.fxMissing") : t("history.partialHistory")}
            </p>
          )}
          <Readout
            point={chart.series[hover ?? chart.series.length - 1]}
            benchValue={
              chart.benchByDate.size > 1
                ? (chart.benchByDate.get(chart.series[hover ?? chart.series.length - 1].date) ?? null)
                : null
            }
            showBenchmark={showBenchmark}
            onBenchmark={chart.isPnl || chart.benchByDate.size < 2 ? undefined : setShowBenchmark}
            currency={currency}
            toDisp={toDisp}
            locale={i18n.language}
          />
          <Plot chart={chart} hover={hover} onHover={setHover} showBenchmark={showBenchmark} currency={currency} locale={i18n.language} />
        </>
      )}
    </section>
  );
}

type Chart = {
  series: HistoryPoint[];
  main: number[];
  capital: number[];
  bench: number[];
  benchByDate: Map<string, number>;
  isPnl: boolean;
  yMin: number;
  yMax: number;
  yTicks: number[];
  xTicks: { at: number; label: string }[];
};

function Plot({
  chart,
  hover,
  onHover,
  showBenchmark,
  currency,
  locale,
}: {
  chart: Chart;
  hover: number | null;
  onHover: (i: number | null) => void;
  showBenchmark: boolean;
  currency: Currency;
  locale: string;
}) {
  const { t } = useTranslation();
  const target = useMemo(
    () => [chart.yMin, chart.yMax, ...resample(chart.main, POINTS), ...resample(chart.capital, POINTS), ...resample(chart.bench, POINTS)],
    [chart],
  );
  const [lo, hi, ...rest] = useTween(target, 550);
  const curve = (n: number) =>
    rest
      .slice(n * POINTS, (n + 1) * POINTS)
      .map((v, i) => `${((i / (POINTS - 1)) * 100).toFixed(2)},${(100 - ((v - lo) / (hi - lo)) * 100).toFixed(2)}`);
  const [main, capital, bench] = [0, 1, 2].map(curve);
  const zero = 100 - ((Math.max(lo, 0) - lo) / (hi - lo)) * 100;
  // Resting positions for the labels; CSS moves them to a new scale.
  const top = (v: number) => `${100 - ((v - chart.yMin) / (chart.yMax - chart.yMin)) * 100}%`;
  const last = chart.series.length - 1;

  function scrub(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    onHover(Math.round(x * last));
  }

  return (
    <div className="mt-5">
      <div
        className="relative h-64 cursor-crosshair touch-pan-y sm:h-80"
        onPointerMove={scrub}
        onPointerDown={scrub}
        onPointerLeave={() => onHover(null)}
      >
        {chart.yTicks.map((v) => (
          <div key={v} className="absolute inset-x-0 border-t border-white/10" style={{ top: top(v) }}>
            <span className="absolute -top-5 left-0 text-xs tabular-nums text-[#a99e8c]">
              {compactMoney(v, currency, locale)}
            </span>
          </div>
        ))}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="fan-open absolute inset-0 h-full w-full overflow-visible"
          role="img"
          aria-label={t("history.title")}
        >
          <polygon points={[...main, `100,${zero}`, `0,${zero}`].join(" ")} fill="#e76b1c" fillOpacity="0.16" />
          {chart.isPnl && (
            <line x1="0" x2="100" y1={zero} y2={zero} stroke="#c9bda9" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
          )}
          <polyline
            points={capital.join(" ")}
            fill="none"
            stroke="#c9bda9"
            strokeWidth="1.5"
            strokeDasharray="3 5"
            vectorEffect="non-scaling-stroke"
            className="transition-opacity duration-300"
            opacity={chart.isPnl ? 0 : 1}
          />
          <polyline
            points={bench.join(" ")}
            fill="none"
            stroke="#f3ead9"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
            className="transition-opacity duration-300"
            opacity={!chart.isPnl && showBenchmark && chart.benchByDate.size > 1 ? 0.8 : 0}
          />
          <polyline points={main.join(" ")} fill="none" stroke="#f2802a" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {hover != null && hover <= last && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-px bg-[#f3ead9]/50"
            style={{ left: `${(hover / last) * 100}%` }}
          >
            {!chart.isPnl && <Dot top={top(chart.capital[hover])} color="#c9bda9" />}
            <Dot top={top(chart.main[hover])} color="#f2802a" />
          </div>
        )}
      </div>
      <div className="relative mt-2 h-5 border-t border-white/15 text-xs text-[#a99e8c]" aria-hidden="true">
        {chart.xTicks.map((tk, i) => (
          <span
            key={i}
            className={`absolute top-1.5 whitespace-nowrap ${
              i === 0 ? "" : i === chart.xTicks.length - 1 ? "-translate-x-full" : "-translate-x-1/2"
            } ${i % 2 ? "max-sm:hidden" : ""}`}
            style={{ left: `${tk.at * 100}%` }}
          >
            {tk.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function Dot({ top, color }: { top: string; color: string }) {
  return (
    <span
      className="absolute left-0 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[#1d1510]"
      style={{ top, background: color }}
    />
  );
}

/** The chart's legend, which is also its reading: today, or the week pointed at. */
function Readout({
  point,
  benchValue,
  showBenchmark,
  onBenchmark,
  currency,
  toDisp,
  locale,
}: {
  point: HistoryPoint;
  benchValue: number | null;
  showBenchmark: boolean;
  /** Absent when there is no index to show or hide. */
  onBenchmark?: (on: boolean) => void;
  currency: Currency;
  toDisp: (v: number) => number;
  locale: string;
}) {
  const { t } = useTranslation();
  const pnl = toDisp(point.pnl);
  const capital = toDisp(point.netCapital);
  const money = (v: number) => formatMoney(v, currency);
  return (
    <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:flex sm:flex-wrap sm:gap-x-9">
      <Reading label={formatDateShort(point.date, locale)} swatch={<span className="h-0.5 w-4 bg-[#f2802a]" />}>
        {money(toDisp(point.value))}
      </Reading>
      <Reading
        label={t("history.capitalSeries")}
        swatch={<span className="w-4 border-t-2 border-dotted border-[#c9bda9]" />}
      >
        {money(capital)}
      </Reading>
      <Reading label={t("history.modePnl")}>
        <span className={pnl > 0 ? "text-[#7fd0a3]" : pnl < 0 ? "text-[#ff9a8f]" : ""}>
          {pnl > 0 ? "+" : ""}
          {money(pnl)}
          {capital > 0 && ` (${formatPct(pnl / capital)})`}
        </span>
      </Reading>
      {onBenchmark && (
        <div>
          <dt>
            <label className="flex cursor-pointer select-none items-center gap-2 text-[#a99e8c]">
              <input
                type="checkbox"
                checked={showBenchmark}
                onChange={(e) => onBenchmark(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#f3ead9]"
              />
              {t("history.benchmarkSeries")}
            </label>
          </dt>
          <dd className={`mt-0.5 font-semibold tabular-nums transition-opacity ${showBenchmark ? "text-[#f3ead9]" : "opacity-40"}`}>
            {benchValue != null ? money(toDisp(benchValue)) : "—"}
          </dd>
        </div>
      )}
    </dl>
  );
}

function Reading({ label, swatch, children }: { label: string; swatch?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt className="flex items-center gap-2 text-[#a99e8c]">
        {swatch}
        {label}
      </dt>
      <dd className="mt-0.5 font-semibold tabular-nums text-[#f3ead9]">{children}</dd>
    </div>
  );
}

// Round a raw step up to 1/2/5 × 10^k so gridline values look natural.
function niceStep(raw: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
  const unit = raw / pow;
  const nice = unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10;
  return nice * pow;
}

// "12 k€"-style compact axis labels.
function compactMoney(v: number, currency: Currency, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(v);
}
