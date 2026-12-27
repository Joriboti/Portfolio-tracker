import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatMoney, formatPct } from "@/lib/currency";
import i18next from "i18next";
import { convertMoney, numberLocale } from "@/lib/money";
import { useDisplayCurrency } from "@/lib/preferences";
import { useSeo } from "@/lib/seo";
import { localeUrl } from "@/lib/locale";
import { useLocale } from "@/components/LocaleLink";
import { RelatedTools } from "@/components/tools/RelatedTools";
import { GuideFaqs, faqSchema } from "@/components/tools/ToolGuide";
import { FORECAST_FAQS_EN, ForecastGuideEn } from "@/components/tools/en-guides";
import { Slider } from "@/components/Slider";
import { useUser } from "@/hooks/useUser";
import { getPortfolio, getPrices } from "@/lib/api";
import { aggregatePositions } from "@/lib/excel-parser";
import {
  projectDeterministic,
  projectMonteCarlo,
  type ContributionFrequency,
} from "@/lib/forecast";

// Public "Projecció" tool: project a passive/ETF portfolio forward with
// recurring contributions, fees and an uncertainty band (Monte Carlo). Pure
// client-side — reuses src/lib/forecast.ts, no backend. Usable without an
// account (another free taster for the funnel).

// The simulation is currency-agnostic: the amounts typed in are read in the
// currency picked here, nothing is converted when it changes. CAD is offered
// although it isn't an app-wide display currency.
const SIM_CURRENCIES = ["EUR", "USD", "CAD"] as const;
type SimCurrency = (typeof SIM_CURRENCIES)[number];

const PRESETS: Record<string, { return: number; volatility: number }> = {
  conservative: { return: 4, volatility: 6 },
  balanced: { return: 6.5, volatility: 11 },
  aggressive: { return: 8.5, volatility: 16 },
};

/** What the home page's demo hands over: ?monthly=200&years=20&risk=balanced. */
function fromUrl() {
  const q = new URLSearchParams(window.location.search);
  const number = (key: string, min: number, max: number, fallback: number) => {
    const raw = q.get(key);
    const v = Number(raw);
    return raw && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  };
  const risk = q.get("risk") ?? "";
  return {
    monthly: number("monthly", 0, 1_000_000, 200),
    years: Math.round(number("years", 1, 60, 20)),
    risk: Object.hasOwn(PRESETS, risk) ? PRESETS[risk] : PRESETS.balanced,
  };
}

export function ForecastPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const { currency: displayCurrency, setCurrency: setDisplayCurrency } = useDisplayCurrency();
  const { user } = useUser();
  // EUR/USD follow the app-wide currency (header switcher); CAD is a local,
  // simulation-only choice that the rest of the app can't display.
  const [cad, setCad] = useState(false);
  const currency: SimCurrency = cad
    ? "CAD"
    : displayCurrency === "USD"
      ? "USD"
      : "EUR";
  // Picking EUR/USD in the header leaves CAD.
  useEffect(() => setCad(false), [displayCurrency]);
  const setCurrency = (c: SimCurrency) => {
    if (c === "CAD") return setCad(true);
    setCad(false);
    setDisplayCurrency(c);
  };

  const [given] = useState(fromUrl);
  const [startValue, setStartValue] = useState(10_000);
  // Logged-in prefill: the user's real portfolio value (live prices + FX),
  // offered as a one-click starting point. Best-effort — any failure just
  // means the button doesn't appear.
  const [portfolioValue, setPortfolioValue] = useState<number | null>(null);
  useEffect(() => {
    if (!user) {
      setPortfolioValue(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await getPortfolio(user.id);
        const open = aggregatePositions(data.transactions).filter((p) => p.isOpen);
        if (open.length === 0) return;
        const { quotes, fxRates } = await getPrices(open.map((p) => p.ticker));
        const byTicker = new Map(quotes.map((q) => [q.ticker, q]));
        let total = 0;
        for (const p of open) {
          const q = byTicker.get(p.ticker);
          if (!q) continue;
          let price = q.price;
          if (q.currency && q.currency !== currency) {
            const conv = convertMoney(q.price, q.currency, currency, fxRates);
            // No rate (e.g. CAD isn't fetched yet): offer no prefill rather
            // than a total that mixes currencies.
            if (!conv) return;
            price = conv.value;
          }
          total += price * p.shares;
        }
        if (!cancelled && total > 0) setPortfolioValue(total);
      } catch {
        /* prefill is optional; the manual input always works */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, currency]);
  const [years, setYears] = useState(given.years);
  const [amount, setAmount] = useState(given.monthly);
  const [frequency, setFrequency] = useState<ContributionFrequency>("monthly");
  const [annualReturn, setAnnualReturn] = useState(given.risk.return); // %
  const [volatility, setVolatility] = useState(given.risk.volatility); // %
  const [ter, setTer] = useState(0.2); // %
  const [taxDrag, setTaxDrag] = useState(0); // %

  const jsonLd = useMemo(
    () => ({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebApplication",
          name: t("forecast.title"),
          applicationCategory: "FinanceApplication",
          operatingSystem: "Web",
          url: localeUrl("/forecast", locale),
          offers: { "@type": "Offer", price: "0", priceCurrency: locale === "en" ? "USD" : "EUR" },
        },
        ...(locale === "en" ? [faqSchema(FORECAST_FAQS_EN)] : []),
      ],
    }),
    [t, locale],
  );

  useSeo({
    title: t("forecast.seoTitle"),
    description: t("forecast.subtitle"),
    jsonLd,
  });

  const contribution = { amount, frequency };

  const det = useMemo(
    () =>
      projectDeterministic({
        startValue,
        years,
        annualReturn: annualReturn / 100,
        ter: ter / 100,
        contribution,
        taxDrag: taxDrag / 100,
      }),
    [startValue, years, annualReturn, ter, amount, frequency, taxDrag],
  );

  const mc = useMemo(
    () =>
      projectMonteCarlo({
        startValue,
        years,
        assets: [
          {
            id: "portfolio",
            weight: 1,
            expectedReturn: annualReturn / 100,
            volatility: volatility / 100,
            ter: ter / 100,
          },
        ],
        correlation: [[1]],
        contribution,
        rebalance: "none",
        taxDrag: taxDrag / 100,
        runs: 1500,
        seed: 12345,
      }),
    [startValue, years, annualReturn, volatility, ter, amount, frequency, taxDrag],
  );

  const invested = mc.invested[mc.invested.length - 1] ?? startValue;
  const fmt = (v: number) => formatMoney(v, currency);

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">{t("forecast.title")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">{t("forecast.subtitle")}</p>
        <p className="mt-3 max-w-2xl rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-800">
          {t("forecast.anyAsset")}
        </p>
      </div>

      {/* Inputs */}
      <section className="card space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">{t("forecast.currency")}</span>
          <div className="inline-flex rounded-full bg-[#efe5d3] p-0.5" role="group" aria-label={t("forecast.currency")}>
            {SIM_CURRENCIES.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={currency === c}
                className={`rounded-full px-3 py-1 text-xs font-medium ${
                  currency === c ? "bg-slate-900 text-[#f7f1e7]" : "text-slate-600 hover:text-slate-900"
                }`}
                onClick={() => setCurrency(c)}
              >
                {c}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-400">{t("forecast.currencyHint")}</span>
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <Field label={t("forecast.startValue", { currency })} value={startValue} step={1000} min={0} onChange={setStartValue} />
          {portfolioValue != null && (
            <button
              type="button"
              className="mb-0.5 rounded-full border border-brand-300 bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100"
              onClick={() => setStartValue(Math.round(portfolioValue))}
            >
              {t("forecast.usePortfolio", { value: formatMoney(portfolioValue, currency) })}
            </button>
          )}
          <Field label={t("forecast.years")} value={years} step={1} min={1} max={60} onChange={setYears} />
          <Field label={t("forecast.contribution", { currency })} value={amount} step={50} min={0} onChange={setAmount} />
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">{t("forecast.frequency")}</span>
            <select
              className="w-32 rounded-md border border-slate-200 px-2 py-1.5 text-sm"
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as ContributionFrequency)}
            >
              <option value="none">{t("forecast.freq.none")}</option>
              <option value="monthly">{t("forecast.freq.monthly")}</option>
              <option value="quarterly">{t("forecast.freq.quarterly")}</option>
              <option value="annual">{t("forecast.freq.annual")}</option>
              <option value="one_off">{t("forecast.freq.oneOff")}</option>
            </select>
          </label>
        </div>

        <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
          <Slider label={t("forecast.contribution", { currency })} display={formatAxis(amount, currency)} value={amount} min={0} max={Math.max(2000, amount)} step={25} onChange={setAmount} />
          <Slider label={t("forecast.years")} display={String(years)} value={years} min={1} max={60} onChange={setYears} />
        </div>

        <div className="flex flex-wrap items-end gap-4">
          <Field label={t("forecast.expectedReturn")} value={annualReturn} step={0.5} suffix="%" onChange={setAnnualReturn} />
          <Field label={t("forecast.volatility")} value={volatility} step={1} min={0} suffix="%" onChange={setVolatility} />
          <Field label={t("forecast.ter")} value={ter} step={0.05} min={0} suffix="%" onChange={setTer} />
          <Field label={t("forecast.taxDrag")} value={taxDrag} step={1} min={0} max={100} suffix="%" onChange={setTaxDrag} />

          <div className="flex items-center gap-1.5">
            {Object.entries(PRESETS).map(([key, p]) => (
              <button
                key={key}
                type="button"
                className="rounded-full border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:border-brand-300 hover:bg-brand-50"
                onClick={() => {
                  setAnnualReturn(p.return);
                  setVolatility(p.volatility);
                }}
              >
                {t(`forecast.preset.${key}`)}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Fan chart */}
      <section className="card">
        <FanChart mc={mc} det={det} currency={currency} />
      </section>

      {/* Summary */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t("forecast.median")} value={fmt(mc.terminal.p50)} accent />
        <Stat label={t("forecast.range")} value={`${fmt(mc.terminal.p10)} – ${fmt(mc.terminal.p90)}`} />
        <Stat label={t("forecast.invested")} value={fmt(invested)} />
        <Stat
          label={t("forecast.gain")}
          value={`${fmt(mc.terminal.p50 - invested)} (${formatPct(invested > 0 ? mc.terminal.p50 / invested - 1 : null)})`}
          tone={mc.terminal.p50 >= invested ? "pos" : "neg"}
        />
      </section>

      <p className="text-xs text-slate-400">{t("forecast.disclaimer")}</p>

      {locale === "en" && (
        <div className="space-y-8 pt-4">
          <ForecastGuideEn />
        </div>
      )}

      <GuideSection />

      {locale === "en" && <GuideFaqs title={t("tools.faqHeading")} faqs={FORECAST_FAQS_EN} />}

      <RelatedTools />
    </div>
  );
}

/* ─────────────────── ETF investing key concepts ─────────────────── */

// Educational section under the simulator: the handful of principles that
// actually decide long-term index-investing outcomes. Pure i18n content —
// also indexable copy for this public page.
const GUIDE_KEYS = [
  "lowCost",
  "keepBuying",
  "diversify",
  "accumulating",
  "stayInvested",
  "quality",
] as const;

function GuideSection() {
  const { t } = useTranslation();
  return (
    <section className="space-y-3 pt-2">
      <div>
        <h2 className="text-lg font-medium text-slate-900">{t("forecast.guide.title")}</h2>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">{t("forecast.guide.intro")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {GUIDE_KEYS.map((k, i) => (
          <div key={k} className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
            <p className="text-sm font-semibold text-slate-800">
              <span className="mr-1.5 text-brand-600">{i + 1}.</span>
              {t(`forecast.guide.${k}.title`)}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">
              {t(`forecast.guide.${k}.body`)}
            </p>
          </div>
        ))}
      </div>
      <p className="text-xs text-slate-400">{t("forecast.guide.note")}</p>
    </section>
  );
}

/* ────────────────────────── inputs / stats ────────────────────────── */

function Field({
  label,
  value,
  step,
  min,
  max,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  step: number;
  min?: number;
  max?: number;
  suffix?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-slate-500">{label}</span>
      <span className="inline-flex items-center gap-1">
        <input
          type="number"
          step={step}
          min={min}
          max={max}
          className="w-28 rounded-md border border-slate-200 px-2 py-1.5 text-right text-sm"
          value={value}
          onChange={(e) => {
            let v = Number(e.target.value);
            if (!Number.isFinite(v)) v = 0;
            if (min != null) v = Math.max(min, v);
            if (max != null) v = Math.min(max, v);
            onChange(v);
          }}
        />
        {suffix && <span className="text-xs text-slate-400">{suffix}</span>}
      </span>
    </label>
  );
}

function Stat({
  label,
  value,
  accent,
  tone,
}: {
  label: string;
  value: string;
  accent?: boolean;
  tone?: "pos" | "neg";
}) {
  return (
    <div className={`rounded-xl border px-4 py-3 ${accent ? "border-brand-300" : "border-slate-200"}`}>
      <p className="text-xs text-slate-500">{label}</p>
      <p
        className={`text-base font-semibold tabular-nums ${
          tone === "pos" ? "text-emerald-600" : tone === "neg" ? "text-rose-600" : accent ? "text-brand-700" : "text-slate-800"
        }`}
      >
        {value}
      </p>
    </div>
  );
}

/* ─────────────────────────── SVG fan chart ────────────────────────── */

function FanChart({
  mc,
  det,
  currency,
}: {
  mc: ReturnType<typeof projectMonteCarlo>;
  det: ReturnType<typeof projectDeterministic>;
  currency: string;
}) {
  const { t } = useTranslation();
  const W = 720;
  const H = 300;
  const padL = 68;
  const padR = 12;
  const padT = 12;
  const padB = 24;
  const n = mc.years.length;
  if (n < 2) return null;

  const maxY = Math.max(...mc.p90, ...det.points.map((p) => p.value));
  const x = (i: number) => padL + (i / (n - 1)) * (W - padL - padR);
  const y = (v: number) => padT + (1 - v / (maxY || 1)) * (H - padT - padB);

  const line = (vals: number[]) => vals.map((v, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(v)}`).join(" ");
  const bandTop = mc.p90.map((v, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(v)}`).join(" ");
  const bandBottom = Array.from({ length: n }, (_, k) => {
    const i = n - 1 - k;
    return `L${x(i)},${y(mc.p10[i])}`;
  }).join(" ");
  const band = `${bandTop} ${bandBottom} Z`;
  const detVals = det.points.map((p) => p.value);

  // Y gridlines (0, 25, 50, 75, 100%).
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * maxY);

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[560px]" role="img" aria-label={t("forecast.title")}>
        {ticks.map((tk, i) => (
          <g key={i}>
            <line x1={padL} y1={y(tk)} x2={W - padR} y2={y(tk)} stroke="#e2e8f0" strokeWidth={1} />
            <text x={padL - 6} y={y(tk) + 3} textAnchor="end" fontSize={9} fill="#94a3b8">
              {formatAxis(tk, currency)}
            </text>
          </g>
        ))}
        {/* p10–p90 band */}
        <path d={band} fill="#e76b1c" fillOpacity={0.13} stroke="none" />
        {/* median */}
        <path d={line(mc.p50)} fill="none" stroke="#d1550f" strokeWidth={2} />
        {/* deterministic (dashed) */}
        <path d={line(detVals)} fill="none" stroke="#0f172a" strokeWidth={1.3} strokeDasharray="4 3" opacity={0.7} />
        {/* invested */}
        <path d={line(mc.invested)} fill="none" stroke="#94a3b8" strokeWidth={1.2} strokeDasharray="2 3" />
        {/* x labels: 0, mid, end */}
        {[0, Math.floor((n - 1) / 2), n - 1].map((i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize={9} fill="#94a3b8">
            {mc.years[i]}y
          </text>
        ))}
      </svg>
      <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-slate-500">
        <Legend color="#d1550f">{t("forecast.legendMedian")}</Legend>
        <Legend color="#e76b1c" faded>{t("forecast.legendBand")}</Legend>
        <Legend color="#0f172a" dashed>{t("forecast.legendDeterministic")}</Legend>
        <Legend color="#94a3b8" dashed>{t("forecast.legendInvested")}</Legend>
      </div>
    </div>
  );
}

// Short y-axis labels ("250 k CAD"): full amounts with a three-letter code
// don't fit the left padding.
function formatAxis(v: number, currency: string): string {
  return new Intl.NumberFormat(numberLocale(i18next.language), {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 0,
  }).format(v);
}

function Legend({ color, faded, dashed, children }: { color: string; faded?: boolean; dashed?: boolean; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="inline-block h-2 w-5 rounded"
        style={{ backgroundColor: color, opacity: faded ? 0.25 : 1, borderTop: dashed ? `2px dashed ${color}` : undefined }}
      />
      {children}
    </span>
  );
}
