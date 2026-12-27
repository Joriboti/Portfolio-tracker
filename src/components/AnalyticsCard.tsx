import { useEffect, useRef, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import {
  getAnalytics,
  refreshHistoricalPrices,
  type AnalyticsMetrics,
} from "@/lib/api";
import { useArrived } from "@/hooks/useMotion";
import { formatPct } from "@/lib/currency";
import { useFigures } from "@/hooks/useFigures";
import type { PortfolioRisk } from "@/lib/risk";

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "needs-backfill" }
  | { kind: "no-data"; reason?: string }
  | {
      kind: "ready";
      metrics: AnalyticsMetrics;
      includedTickers: string[];
      excludedTickers: string[];
      includedWeight: number;
      benchmark: string;
      riskFreeRate: number;
      risk: PortfolioRisk | null;
    };

const DEFAULT_RF = 0.03;

function num(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return "—";
  return n.toFixed(digits);
}

function Tooltip({ children, text }: { children: React.ReactNode; text: string }) {
  return (
    <span className="relative inline-flex items-center group">
      {children}
      <span className="ml-1 text-slate-400 cursor-help text-xs">ⓘ</span>
      <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 hidden group-hover:block w-64 bg-slate-900 text-white text-xs rounded-md p-2 z-10 shadow-lg whitespace-normal">
        {text}
      </span>
    </span>
  );
}

function Metric({
  label,
  value,
  tooltip,
  tone,
  scale,
}: {
  label: string;
  value: string;
  tooltip: string;
  /** The ends of the line under the figure, and what it is measured against. */
  scale: { at: number; min: number; max: number; mark?: number };
  tone?: "positive" | "negative" | "neutral";
}) {
  const color =
    tone === "positive"
      ? "text-emerald-700"
      : tone === "negative"
        ? "text-rose-600"
        : "text-slate-900";
  return (
    <div className="border-t-2 border-slate-900 pt-3">
      <div className="text-sm text-slate-600">
        <Tooltip text={tooltip}>{label}</Tooltip>
      </div>
      <div className={`mt-1 font-display text-3xl font-semibold tabular-nums tracking-tight ${color}`}>{value}</div>
      <Scale {...scale} />
    </div>
  );
}

// Where the figure falls between two ends, with the mark it is judged against.
function Scale({ at, min, max, mark }: { at: number; min: number; max: number; mark?: number }) {
  const root = useRef<HTMLDivElement>(null);
  const arrived = useArrived(root);
  const pos = (v: number) => Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
  return (
    <div ref={root} aria-hidden="true" className="relative mt-4 h-1 rounded-full bg-[#e6dac4]">
      {mark != null && (
        <span className="absolute -top-1 h-3 w-px bg-slate-500" style={{ left: `${pos(mark)}%` }} />
      )}
      <span
        className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-600 ring-2 ring-[#fffdf8] transition-[left] duration-1000 ease-out motion-reduce:transition-none"
        style={{ left: `${arrived && Number.isFinite(at) ? pos(at) : pos(mark ?? min)}%` }}
      />
    </div>
  );
}

export function AnalyticsCard({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [rfInput, setRfInput] = useState<string>((DEFAULT_RF * 100).toFixed(1));
  const [backfilling, setBackfilling] = useState(false);

  const load = useCallback(
    async (rf: number) => {
      setState({ kind: "loading" });
      try {
        const res = await getAnalytics(userId, rf);
        if (!res.ok) {
          setState({ kind: "error", message: res.reason ?? "unknown" });
          return;
        }
        if (!res.ready) {
          if (res.reason?.includes("historical_prices table")) {
            setState({ kind: "needs-backfill" });
          } else {
            setState({ kind: "no-data", reason: res.reason });
          }
          return;
        }
        if (!res.metrics) {
          setState({ kind: "no-data", reason: res.reason });
          return;
        }
        setState({
          kind: "ready",
          metrics: res.metrics,
          includedTickers: res.includedTickers ?? [],
          excludedTickers: res.excludedTickers ?? [],
          includedWeight: res.includedWeight ?? 0,
          benchmark: res.benchmark ?? "^GSPC",
          riskFreeRate: res.riskFreeRate ?? rf,
          risk: res.risk ?? null,
        });
      } catch (e) {
        setState({ kind: "error", message: (e as Error).message });
      }
    },
    [userId],
  );

  useEffect(() => {
    void load(DEFAULT_RF);
  }, [load]);

  const handleBackfill = useCallback(async () => {
    if (backfilling) return;
    setBackfilling(true);
    try {
      await refreshHistoricalPrices(userId);
      await load(parseFloat(rfInput) / 100);
    } catch (e) {
      setState({ kind: "error", message: (e as Error).message });
    } finally {
      setBackfilling(false);
    }
  }, [userId, rfInput, backfilling, load]);

  const handleRfApply = useCallback(() => {
    const v = parseFloat(rfInput) / 100;
    if (Number.isFinite(v)) void load(v);
  }, [rfInput, load]);

  return (
    <section className="card overflow-hidden">
      <div className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="section-title">
          {t("analytics.title")}
        </h2>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span>{t("analytics.benchmark")}: <strong>S&amp;P 500</strong></span>
          <span>•</span>
          <span>{t("analytics.window")}</span>
        </div>
      </div>

      {state.kind === "loading" && (
        <p className="text-sm text-slate-500 py-4">{t("common.loading")}</p>
      )}

      {state.kind === "error" && (
        <div className="text-sm text-rose-700 bg-rose-50 rounded p-3">
          {t("analytics.error")}: {state.message}
        </div>
      )}

      {state.kind === "needs-backfill" && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-900">
          <p className="mb-2">{t("analytics.needsBackfill")}</p>
          <button
            onClick={() => void handleBackfill()}
            disabled={backfilling}
            className="btn-primary text-sm px-4 py-2"
          >
            {backfilling
              ? t("analytics.backfilling")
              : t("analytics.runBackfill")}
          </button>
        </div>
      )}

      {state.kind === "no-data" && (
        <div className="bg-slate-50 rounded-lg p-4 text-sm text-slate-600">
          <p className="mb-2">{t("analytics.noData")}</p>
          <button
            onClick={() => void handleBackfill()}
            disabled={backfilling}
            className="btn-ghost text-sm px-3 py-1.5"
          >
            {backfilling
              ? t("analytics.backfilling")
              : t("analytics.runBackfill")}
          </button>
        </div>
      )}

      {state.kind === "ready" && (
        <>
          <div className="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 lg:grid-cols-6">
            <Metric
              label={t("analytics.beta")}
              scale={{ at: state.metrics.beta, min: 0, max: 2, mark: 1 }}
              value={num(state.metrics.beta, 2)}
              tooltip={t("analytics.tipBeta")}
              tone={state.metrics.beta > 1 ? "negative" : "neutral"}
            />
            <Metric
              label={t("analytics.alpha")}
              scale={{ at: state.metrics.alpha, min: -0.2, max: 0.2, mark: 0 }}
              value={formatPct(state.metrics.alpha)}
              tooltip={t("analytics.tipAlpha")}
              tone={
                state.metrics.alpha > 0
                  ? "positive"
                  : state.metrics.alpha < 0
                    ? "negative"
                    : "neutral"
              }
            />
            <Metric
              label={t("analytics.sharpe")}
              scale={{ at: state.metrics.sharpe, min: -1, max: 3, mark: 1 }}
              value={num(state.metrics.sharpe, 2)}
              tooltip={t("analytics.tipSharpe")}
              tone={
                state.metrics.sharpe > 1
                  ? "positive"
                  : state.metrics.sharpe < 0
                    ? "negative"
                    : "neutral"
              }
            />
            <Metric
              label={t("analytics.volatility")}
              scale={{ at: state.metrics.volatility, min: 0, max: 0.5 }}
              value={formatPct(state.metrics.volatility)}
              tooltip={t("analytics.tipVolatility")}
            />
            <Metric
              label={t("analytics.maxDD")}
              scale={{ at: -state.metrics.maxDrawdown, min: 0, max: 0.6 }}
              value={formatPct(state.metrics.maxDrawdown)}
              tooltip={t("analytics.tipMaxDD")}
              tone="negative"
            />
            <Metric
              label={t("analytics.rSquared")}
              scale={{ at: state.metrics.rSquared, min: 0, max: 1 }}
              value={num(state.metrics.rSquared * 100, 1) + "%"}
              tooltip={t("analytics.tipRSquared")}
            />
          </div>

          <RiskInWords metrics={state.metrics} risk={state.risk} />

          <div className="mt-8 flex flex-wrap gap-x-10 gap-y-2 text-sm text-slate-600">
            <div>
              {t("analytics.portfolioReturn")}:{" "}
              <strong>{formatPct(state.metrics.portfolioAnnualReturn)}</strong>
            </div>
            <div>
              {t("analytics.marketReturn")}:{" "}
              <strong>{formatPct(state.metrics.marketAnnualReturn)}</strong>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-end gap-4 border-t border-[#e0d2b8] pt-4">
            <label className="text-xs text-slate-600">
              <span className="block mb-1">{t("analytics.riskFreeLabel")}</span>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.1"
                  min="-5"
                  max="20"
                  value={rfInput}
                  onChange={(e) => setRfInput(e.target.value)}
                  className="w-20 px-2 py-1 border border-slate-200 rounded text-sm"
                />
                <span className="text-slate-500">%</span>
                <button
                  onClick={handleRfApply}
                  className="btn-ghost text-xs px-3 py-1"
                >
                  {t("analytics.applyRf")}
                </button>
              </div>
            </label>
            {state.excludedTickers.length > 0 && (
              <div className="text-xs text-slate-500 flex-1 min-w-0">
                <Tooltip text={t("analytics.tipExcluded")}>
                  <span>
                    {t("analytics.excludedCount", {
                      count: state.excludedTickers.length,
                    })}
                  </span>
                </Tooltip>
                : {state.excludedTickers.join(", ")}
              </div>
            )}
          </div>

          <p className="mt-3 text-xs text-slate-500">
            {t("analytics.disclaimer", {
              weeks: state.metrics.weeks,
              pct: ((state.includedWeight ?? 0) * 100).toFixed(0),
            })}
          </p>
        </>
      )}
    </section>
  );
}

const RISK_ROWS = 5;

/** The figures above in a couple of sentences, and which holdings are behind them. */
function RiskInWords({ metrics, risk }: { metrics: AnalyticsMetrics; risk: PortfolioRisk | null }) {
  const { t, i18n } = useTranslation();
  const { share, points } = useFigures();
  const day = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString(i18n.language, { dateStyle: "medium" });
  const drop = risk?.drawdown;
  const shares = risk?.shares ?? [];
  return (
    <div className="mt-8 grid gap-8 lg:grid-cols-2">
      <div className="space-y-2 text-slate-700">
        <p>
          {t("analytics.plainBeta", {
            move: points(metrics.beta * -0.1),
            r2: share(metrics.rSquared),
          })}
        </p>
        {drop && (
          <p>
            {t("analytics.plainDrop", { depth: formatPct(drop.depth), from: day(drop.from), to: day(drop.to) })}{" "}
            {drop.recovered
              ? t("analytics.plainRecovered", { when: day(drop.recovered) })
              : t("analytics.plainNotRecovered")}
          </p>
        )}
      </div>
      {shares.length > 1 && (
        <div>
          <h3 className="font-semibold text-slate-900">{t("analytics.riskTitle")}</h3>
          <table className="table-base mt-1 tabular-nums">
            <thead>
              <tr>
                <th>{t("dashboard.headers.ticker")}</th>
                <th className="text-right">{t("analytics.riskShare")}</th>
                <th className="text-right">{t("analytics.riskWeight")}</th>
              </tr>
            </thead>
            <tbody>
              {shares.slice(0, RISK_ROWS).map((s) => (
                <tr key={s.ticker}>
                  <td className="font-medium">{s.ticker}</td>
                  <td className="text-right font-medium text-slate-900">{share(s.share)}</td>
                  <td className="text-right text-slate-600">{share(s.weight)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-sm text-slate-600">{t("analytics.riskNote")}</p>
        </div>
      )}
    </div>
  );
}
