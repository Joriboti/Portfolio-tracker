import { useEffect, useMemo, useState, type PointerEvent } from "react";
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
import { Choice } from "@/components/Choice";
import { Count } from "@/components/Count";
import { PageBand, PageBody } from "@/components/PageBand";
import { useTween } from "@/hooks/useMotion";
import { resample } from "@/lib/resample";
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
  const preset =
    Object.keys(PRESETS).find((k) => PRESETS[k].return === annualReturn && PRESETS[k].volatility === volatility) ?? null;

  return (
    <>
      <PageBand
        title={t("forecast.title")}
        lead={
          <>
            <p>{t("forecast.subtitle")}</p>
            <p className="text-sm text-[#a99e8c]">{t("forecast.anyAsset")}</p>
          </>
        }
      >
        <div className="mt-10 grid gap-x-12 gap-y-8 border-t border-white/15 pt-8 lg:grid-cols-[21rem_minmax(0,1fr)]">
          <div>
            <p className="text-sm text-[#c9bda9]">{t("forecast.median")}</p>
            <p className="mt-1 whitespace-nowrap font-display text-4xl font-semibold tabular-nums tracking-tight text-[#f3ead9]">
              <Count value={mc.terminal.p50} format={fmt} ms={400} />
            </p>
            <div className="mt-6 space-y-3">
              <Slider dark label={t("forecast.contribution", { currency })} display={formatAxis(amount, currency)} value={amount} min={0} max={Math.max(2000, amount)} step={25} onChange={setAmount} />
              <Slider dark label={t("forecast.years")} display={String(years)} value={years} min={1} max={60} onChange={setYears} />
              <Choice
                dark
                label={t("home.fan.risk")}
                value={preset}
                onChange={(key) => {
                  setAnnualReturn(PRESETS[key].return);
                  setVolatility(PRESETS[key].volatility);
                }}
                options={Object.keys(PRESETS).map((key) => ({ value: key, text: t(`forecast.preset.${key}`) }))}
              />
            </div>
            <dl className="mt-7 space-y-3 text-sm">
              <Stat label={t("forecast.range")} value={`${fmt(mc.terminal.p10)} – ${fmt(mc.terminal.p90)}`} />
              <Stat label={t("forecast.invested")} value={fmt(invested)} />
              <Stat
                label={t("forecast.gain")}
                value={`${fmt(mc.terminal.p50 - invested)} (${formatPct(invested > 0 ? mc.terminal.p50 / invested - 1 : null)})`}
                tone={mc.terminal.p50 >= invested ? "pos" : "neg"}
              />
            </dl>
          </div>
          <FanChart mc={mc} det={det} currency={currency} />
        </div>
      </PageBand>
      <PageBody className="space-y-8">
      {/* Inputs */}
      <section className="card space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-600">{t("forecast.currency")}</span>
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
          <span className="text-xs text-slate-500">{t("forecast.currencyHint")}</span>
        </div>
        <div className="flex flex-wrap items-end gap-x-5 gap-y-4">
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
            <span className="text-sm text-slate-600">{t("forecast.frequency")}</span>
            <select
              className="w-32 rounded-lg border border-[#e0d2b8] bg-white px-2.5 py-2 text-sm"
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

        <div className="flex flex-wrap items-end gap-x-5 gap-y-4">
          <Field label={t("forecast.expectedReturn")} value={annualReturn} step={0.5} suffix="%" onChange={setAnnualReturn} />
          <Field label={t("forecast.volatility")} value={volatility} step={1} min={0} suffix="%" onChange={setVolatility} />
          <Field label={t("forecast.ter")} value={ter} step={0.05} min={0} suffix="%" onChange={setTer} />
          <Field label={t("forecast.taxDrag")} value={taxDrag} step={1} min={0} max={100} suffix="%" onChange={setTaxDrag} />
        </div>
      </section>

      <p className="text-sm text-slate-600">{t("forecast.disclaimer")}</p>

      <GuideSection />

      {locale === "en" && (
        <div className="guide">
          <ForecastGuideEn />
          <GuideFaqs title={t("tools.faqHeading")} faqs={FORECAST_FAQS_EN} />
        </div>
      )}

      <RelatedTools />
      </PageBody>
    </>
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
    <section className="pt-6">
      <div>
        <h2 className="section-title">{t("forecast.guide.title")}</h2>
        <p className="mt-2 max-w-2xl leading-relaxed text-slate-700">{t("forecast.guide.intro")}</p>
      </div>
      <div className="mt-6 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {GUIDE_KEYS.map((k, i) => (
          <div key={k} className="scroll-rise border-t-2 border-slate-900 pt-3">
            <p className="font-display text-lg font-semibold text-slate-900">
              <span className="mr-1.5 text-brand-600">{i + 1}</span>
              {t(`forecast.guide.${k}.title`)}
            </p>
            <p className="mt-1 leading-relaxed text-slate-700">
              {t(`forecast.guide.${k}.body`)}
            </p>
          </div>
        ))}
      </div>
      <p className="mt-6 text-xs text-slate-500">{t("forecast.guide.note")}</p>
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
      <span className="text-sm text-slate-600">{label}</span>
      <span className="inline-flex items-center gap-1">
        <input
          type="number"
          step={step}
          min={min}
          max={max}
          className="w-28 rounded-lg border border-[#e0d2b8] bg-white px-2.5 py-2 text-right text-sm"
          value={value}
          onChange={(e) => {
            let v = Number(e.target.value);
            if (!Number.isFinite(v)) v = 0;
            if (min != null) v = Math.max(min, v);
            if (max != null) v = Math.min(max, v);
            onChange(v);
          }}
        />
        {suffix && <span className="text-xs text-slate-500">{suffix}</span>}
      </span>
    </label>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "pos" | "neg" }) {
  return (
    <div className="border-t border-white/15 pt-2.5">
      <dt className="text-[#a99e8c]">{label}</dt>
      <dd
        className={`mt-0.5 font-semibold tabular-nums ${
          tone === "pos" ? "text-[#7fd0a3]" : tone === "neg" ? "text-[#ff9a8f]" : "text-[#f3ead9]"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}

/* ─────────────────────────── fan chart ────────────────────────── */

const POINTS = 61;

// The outcomes, year by year. Every curve glides to its new shape, and pointing
// at a year reads that year off.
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
  const [hover, setHover] = useState<number | null>(null);
  const n = mc.years.length;
  const steady = det.points.map((p) => p.value);
  const top = Math.max(...mc.p90, ...steady) * 1.04 || 1;
  const [scale, ...rest] = useTween([
    top,
    ...[mc.p10, mc.p50, mc.p90, mc.invested, steady].flatMap((line) => resample(line, POINTS)),
  ]);
  const curve = (i: number) =>
    rest
      .slice(i * POINTS, (i + 1) * POINTS)
      .map((v, k) => `${((k / (POINTS - 1)) * 100).toFixed(2)},${(100 - (v / scale) * 100).toFixed(2)}`);
  const [low, mid, high, invested, fixed] = [0, 1, 2, 3, 4].map(curve);
  if (n < 2) return null;

  const at = Math.min(hover ?? n - 1, n - 1);
  const height = (v: number) => `${(v / top) * 100}%`;
  function scrub(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    setHover(Math.round(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * (n - 1)));
  }

  return (
    <div className="flex min-w-0 flex-col">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:flex sm:flex-wrap sm:gap-x-8">
        <Reading label={t("forecast.years")} value={String(mc.years[at])} />
        <Reading label={t("forecast.legendMedian")} color="#f2802a" value={formatAxis(mc.p50[at], currency, 1)} />
        <Reading
          label={t("forecast.legendBand")}
          color="#6b3a18"
          value={`${formatAxis(mc.p10[at], currency, 1)} – ${formatAxis(mc.p90[at], currency, 1)}`}
        />
        <Reading label={t("forecast.legendDeterministic")} color="#f3ead9" value={formatAxis(steady[at] ?? steady[steady.length - 1], currency, 1)} />
        <Reading label={t("forecast.legendInvested")} color="#a99e8c" dashed value={formatAxis(mc.invested[at], currency, 1)} />
      </dl>
      <div
        className="relative mt-6 h-64 cursor-crosshair touch-pan-y sm:h-80 lg:h-auto lg:min-h-[20rem] lg:flex-1"
        onPointerMove={scrub}
        onPointerDown={scrub}
        onPointerLeave={() => setHover(null)}
      >
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <div key={f} className="absolute inset-x-0 border-t border-white/10" style={{ bottom: `${(f / 1.04) * 100}%` }}>
            <span className="absolute left-0 top-1 text-xs tabular-nums text-[#a99e8c]">
              {formatAxis((f * top) / 1.04, currency)}
            </span>
          </div>
        ))}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="fan-open absolute inset-0 h-full w-full"
          role="img"
          aria-label={t("forecast.title")}
        >
          <polygon points={[...high, ...[...low].reverse()].join(" ")} fill="#e76b1c" fillOpacity="0.28" />
          <polyline points={invested.join(" ")} fill="none" stroke="#a99e8c" strokeWidth="1.5" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
          <polyline points={fixed.join(" ")} fill="none" stroke="#f3ead9" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          <polyline points={mid.join(" ")} fill="none" stroke="#f2802a" strokeWidth="3" vectorEffect="non-scaling-stroke" />
        </svg>
        {hover != null && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-px bg-[#f3ead9]/50"
            style={{ left: `${(at / (n - 1)) * 100}%` }}
          >
            {[mc.p90, mc.p50, mc.p10].map((line, i) => (
              <span
                key={i}
                className={`absolute left-0 h-3 w-3 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-[#1d1510] ${i === 1 ? "bg-[#f2802a]" : "bg-[#f3ead9]"}`}
                style={{ bottom: height(line[at]) }}
              />
            ))}
          </div>
        )}
      </div>
      <div className="mt-2 flex justify-between border-t border-white/15 pt-1.5 text-xs tabular-nums text-[#a99e8c]" aria-hidden="true">
        {[0, Math.floor((n - 1) / 2), n - 1].map((i, k) => (
          <span key={k}>{mc.years[i]}</span>
        ))}
      </div>
    </div>
  );
}

function Reading({ label, value, color, dashed }: { label: string; value: string; color?: string; dashed?: boolean }) {
  return (
    <div>
      <dt className="flex items-center gap-2 text-[#a99e8c]">
        {color && (
          <span
            aria-hidden="true"
            className="w-4 shrink-0"
            style={{ borderTop: `3px ${dashed ? "dotted" : "solid"} ${color}` }}
          />
        )}
        {label}
      </dt>
      <dd className="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-[#f3ead9]">{value}</dd>
    </div>
  );
}

// Short y-axis labels ("250 k CAD"): full amounts with a three-letter code
// don't fit the left padding.
function formatAxis(v: number, currency: string, digits = 0): string {
  return new Intl.NumberFormat(numberLocale(i18next.language), {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: digits,
  }).format(v);
}
