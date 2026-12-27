import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import i18n from "@/lib/i18n";
import { calculateSimpleDCF, impliedGrowth } from "@/lib/dcf";
import { grahamValue, grahamGrowthClamped, GRAHAM_GROWTH_CAP } from "@/lib/graham";
import { monteCarloSimpleDCF } from "@/lib/montecarlo";
import { numberLocale } from "@/lib/money";
import { useDisplayCurrency } from "@/lib/preferences";
import { Count } from "@/components/Count";
import { CurrencySwitcher } from "@/components/CurrencySwitcher";

// Self-contained, signup-free calculator widgets for the tool landing pages
// (see App.tsx). Each is a thin, controlled UI over the pure, tested math in
// src/lib (dcf.ts, graham.ts, montecarlo.ts) — no backend, no session, no live
// quotes: the visitor types the inputs.
//
// Presentation only: every label, result caption and explanatory note comes
// from the locale files under `calc.*`. The widgets are mounted on the ca and
// es landings too (/calculadora-dcf, /simulador-monte-carlo…), where English
// labels used to leak through; the maths below is untouched and unduplicated.

const num = (s: string): number => {
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
};
// Amounts follow the app-wide display currency (EUR or USD, toggled in the
// header or on each widget). Nothing is converted: the visitor's own inputs
// are simply read in that currency.
function useMoney() {
  const { currency } = useDisplayCurrency();
  const symbol = currency === "EUR" ? "€" : currency === "USD" ? "$" : currency === "GBP" ? "£" : currency;
  const money = (n: number) =>
    Number.isFinite(n)
      ? new Intl.NumberFormat(numberLocale(i18n.language), {
          style: "currency",
          currency,
          maximumFractionDigits: 2,
        }).format(n)
      : "—";
  return { money, symbol };
}
const pct = (n: number) => (Number.isFinite(n) ? `${(n * 100).toFixed(1)}%` : "—");

function Field({
  label,
  value,
  onChange,
  suffix,
  step = "any",
  slide,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  suffix?: string;
  step?: string;
  /** Lowest, highest and step of the slider under the box, where one helps. */
  slide?: [number, number, number];
}) {
  const at = num(value);
  return (
    <div className="text-sm">
    <label className="flex flex-col gap-1.5">
      <span className="text-slate-700">{label}</span>
      <span className="flex items-center rounded-lg border border-[#e0d2b8] bg-white focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/40">
        <input
          type="number"
          inputMode="decimal"
          step={step}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-lg bg-transparent px-3 py-2 outline-none"
        />
        {suffix ? <span className="px-3 text-slate-500">{suffix}</span> : null}
      </span>
    </label>
    {slide && (
      <input
        type="range"
        aria-label={label}
        min={slide[0]}
        max={slide[1]}
        step={slide[2]}
        value={Number.isFinite(at) ? at : slide[0]}
        onChange={(e) => onChange(e.target.value)}
        className="slider"
        style={
          {
            "--filled": `${Math.min(100, Math.max(0, (((Number.isFinite(at) ? at : slide[0]) - slide[0]) / (slide[1] - slide[0])) * 100))}%`,
          } as CSSProperties
        }
      />
    )}
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: ReactNode; accent?: boolean }) {
  return (
    <div className={accent ? "order-first w-full" : "border-t border-white/15 pt-3"}>
      <p className="text-sm text-[#c9bda9]">{label}</p>
      <p
        className={`mt-0.5 font-semibold tabular-nums ${
          accent
            ? "break-words font-display text-4xl tracking-tight text-[#f3ead9] sm:text-5xl"
            : "text-xl text-[#f3ead9]"
        }`}
      >
        {value}
      </p>
    </div>
  );
}

// What you put in on the left, what comes out on the right.
function Shell({ results, note, children }: { results: ReactNode; note: ReactNode; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="card grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <div>
        <div className="mb-5 flex items-center gap-2.5">
          <span className="text-sm text-slate-600">{t("currencySwitcher.label")}</span>
          <CurrencySwitcher />
        </div>
        {children}
      </div>
      <div className="flex flex-col gap-5 rounded-xl bg-[#1d1510] p-5 sm:p-7">
        {results}
        <div className="mt-auto pt-2 text-xs leading-relaxed text-[#a99e8c]">{note}</div>
      </div>
    </div>
  );
}

/** Two amounts as two bars on one scale. */
function Versus({ rows }: { rows: { label: string; value: number; text: string; color: string }[] }) {
  const max = Math.max(...rows.map((r) => (Number.isFinite(r.value) ? r.value : 0)), 0.0001);
  return (
    <dl className="space-y-3 text-sm">
      {rows.map((r) => (
        <div key={r.label}>
          <div className="flex justify-between gap-4">
            <dt className="text-[#c9bda9]">{r.label}</dt>
            <dd className="font-semibold tabular-nums text-[#f3ead9]">{r.text}</dd>
          </div>
          <div className="mt-1.5 h-4 overflow-hidden rounded-sm bg-white/10" aria-hidden="true">
            <div
              className="h-full rounded-sm transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: `${(Math.max(0, Number.isFinite(r.value) ? r.value : 0) / max) * 100}%`, background: r.color }}
            />
          </div>
        </div>
      ))}
    </dl>
  );
}

/** A figure that glides to its new value, or a dash when there is none. */
function Moving({ value, format }: { value: number | null; format: (v: number) => string }) {
  return value != null && Number.isFinite(value) ? <Count value={value} format={format} ms={350} /> : <>—</>;
}

export function DcfCalculator() {
  const { t } = useTranslation();
  const { money, symbol } = useMoney();
  const [eps, setEps] = useState("6");
  const [growth, setGrowth] = useState("10");
  const [years, setYears] = useState("10");
  const [mult, setMult] = useState("18");
  const [ret, setRet] = useState("10");
  const [price, setPrice] = useState("150");

  const r = useMemo(
    () =>
      calculateSimpleDCF({
        baseMetric: num(eps),
        growthRate: num(growth) / 100,
        years: num(years),
        exitMultiple: num(mult),
        desiredReturn: num(ret) / 100,
        currentPrice: num(price),
      }),
    [eps, growth, years, mult, ret, price],
  );

  return (
    <Shell
      note={t("calc.notes.dcf")}
      results={
        <>
          <Stat label={t("calc.stats.fairValue")} value={<Moving value={r.fairValue} format={money} />} accent />
          <Versus
            rows={[
              { label: t("calc.stats.fairValue"), value: r.fairValue, text: money(r.fairValue), color: "#e76b1c" },
              { label: t("calc.fields.currentPrice"), value: num(price), text: money(num(price)), color: "#f3ead9" },
            ]}
          />
          <div className="grid grid-cols-2 gap-6">
            <Stat label={t("calc.stats.upside")} value={<Moving value={r.upsideVsPrice} format={pct} />} />
            <Stat label={t("calc.stats.impliedReturn")} value={<Moving value={r.impliedReturn} format={pct} />} />
          </div>
        </>
      }
    >
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Field label={t("calc.fields.epsFcf")} value={eps} onChange={setEps} suffix={symbol} />
        <Field label={t("calc.fields.growth")} value={growth} onChange={setGrowth} suffix="%" slide={[0, 40, 0.5]} />
        <Field label={t("calc.fields.years")} value={years} onChange={setYears} slide={[1, 40, 1]} />
        <Field label={t("calc.fields.exitMultiple")} value={mult} onChange={setMult} suffix="×" slide={[5, 50, 0.5]} />
        <Field label={t("calc.fields.requiredReturn")} value={ret} onChange={setRet} suffix="%" slide={[1, 25, 0.5]} />
        <Field label={t("calc.fields.currentPrice")} value={price} onChange={setPrice} suffix={symbol} />
      </div>
    </Shell>
  );
}

export function ReverseDcfCalculator() {
  const { t } = useTranslation();
  const { symbol } = useMoney();
  const [price, setPrice] = useState("150");
  const [eps, setEps] = useState("6");
  const [years, setYears] = useState("10");
  const [mult, setMult] = useState("18");
  const [ret, setRet] = useState("10");

  const g = useMemo(
    () =>
      impliedGrowth({
        currentPrice: num(price),
        baseMetric: num(eps),
        years: num(years),
        exitMultiple: num(mult),
        desiredReturn: num(ret) / 100,
      }),
    [price, eps, years, mult, ret],
  );

  return (
    <Shell
      note={t("calc.notes.reverse")}
      results={
        <>
          <Stat label={t("calc.stats.impliedGrowth")} value={<Moving value={g} format={pct} />} accent />
        </>
      }
    >
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Field label={t("calc.fields.currentPrice")} value={price} onChange={setPrice} suffix={symbol} />
        <Field label={t("calc.fields.epsFcf")} value={eps} onChange={setEps} suffix={symbol} />
        <Field label={t("calc.fields.years")} value={years} onChange={setYears} slide={[1, 40, 1]} />
        <Field label={t("calc.fields.exitMultiple")} value={mult} onChange={setMult} suffix="×" slide={[5, 50, 0.5]} />
        <Field label={t("calc.fields.requiredReturn")} value={ret} onChange={setRet} suffix="%" slide={[1, 25, 0.5]} />
      </div>
    </Shell>
  );
}

export function GrahamCalculator() {
  const { t } = useTranslation();
  const { money, symbol } = useMoney();
  const [eps, setEps] = useState("6");
  const [growth, setGrowth] = useState("8");
  const [aaa, setAaa] = useState("4.5");

  const v = useMemo(() => grahamValue(num(eps), num(growth), num(aaa)), [eps, growth, aaa]);
  const clamped = grahamGrowthClamped(num(growth));

  return (
    <Shell
      note={
        <>
          {t("calc.notes.graham")} {clamped ? t("calc.notes.grahamCapped", { cap: GRAHAM_GROWTH_CAP }) : ""}
        </>
      }
      results={
        <>
          <Stat label={t("calc.stats.graham")} value={<Moving value={v} format={money} />} accent />
        </>
      }
    >
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Field label={t("calc.fields.trailingEps")} value={eps} onChange={setEps} suffix={symbol} />
        <Field label={t("calc.fields.expectedGrowth")} value={growth} onChange={setGrowth} suffix="%" slide={[0, 25, 0.5]} />
        <Field label={t("calc.fields.aaaYield")} value={aaa} onChange={setAaa} suffix="%" slide={[1, 10, 0.1]} />
      </div>
    </Shell>
  );
}

export function CompoundGrowthCalculator() {
  const { t } = useTranslation();
  const { money, symbol } = useMoney();
  const [initial, setInitial] = useState("10000");
  const [monthly, setMonthly] = useState("500");
  const [ret, setRet] = useState("7");
  const [years, setYears] = useState("20");

  const out = useMemo(() => {
    const P = num(initial);
    const c = num(monthly);
    const yrs = num(years);
    const rMonthly = num(ret) / 100 / 12;
    const months = Math.round(yrs * 12);
    if (![P, c, yrs].every(Number.isFinite) || months <= 0) {
      return { future: NaN, contributed: NaN, growth: NaN };
    }
    let bal = P;
    for (let m = 0; m < months; m++) bal = bal * (1 + rMonthly) + c;
    const contributed = P + c * months;
    return { future: bal, contributed, growth: bal - contributed };
  }, [initial, monthly, ret, years]);

  return (
    <Shell
      note={t("calc.notes.compound")}
      results={
        <>
          <Stat label={t("calc.stats.futureValue")} value={<Moving value={out.future} format={money} />} accent />
          <Versus
            rows={[
              { label: t("calc.stats.contributed"), value: out.contributed, text: money(out.contributed), color: "#f3ead9" },
              { label: t("calc.stats.investmentGrowth"), value: out.growth, text: money(out.growth), color: "#e76b1c" },
            ]}
          />
        </>
      }
    >
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Field label={t("calc.fields.initial")} value={initial} onChange={setInitial} suffix={symbol} />
        <Field label={t("calc.fields.monthly")} value={monthly} onChange={setMonthly} suffix={symbol} />
        <Field label={t("calc.fields.expectedReturn")} value={ret} onChange={setRet} suffix="%" slide={[0, 15, 0.5]} />
        <Field label={t("calc.fields.years")} value={years} onChange={setYears} slide={[1, 40, 1]} />
      </div>
    </Shell>
  );
}

export function MonteCarloCalculator() {
  const { t } = useTranslation();
  const { money, symbol } = useMoney();
  const [eps, setEps] = useState("6");
  const [growth, setGrowth] = useState("10");
  const [growthSd, setGrowthSd] = useState("3");
  const [years, setYears] = useState("10");
  const [mult, setMult] = useState("18");
  const [multSd, setMultSd] = useState("4");
  const [ret, setRet] = useState("10");
  const [price, setPrice] = useState("150");
  const [seed, setSeed] = useState(0); // re-run trigger

  const res = useMemo(() => {
    void seed;
    return monteCarloSimpleDCF(
      {
        baseMetric: num(eps),
        growthRate: num(growth) / 100,
        years: num(years),
        exitMultiple: num(mult),
        desiredReturn: num(ret) / 100,
        currentPrice: num(price),
      },
      { growthSd: num(growthSd) / 100, multipleSd: num(multSd) },
      5000,
    );
  }, [eps, growth, growthSd, years, mult, multSd, ret, price, seed]);

  const maxCount = Math.max(1, ...res.bins.map((b) => b.count));

  return (
    <Shell
      note={
        <div className="flex items-center justify-between gap-4">
          <span>{t("calc.notes.mcRuns", { runs: res.runs.toLocaleString(i18n.language) })}</span>
          <button onClick={() => setSeed((s) => s + 1)} className="btn-dark shrink-0">
            {t("calc.rerun")}
          </button>
        </div>
      }
      results={
        <>
          <Stat label={t("calc.stats.p50")} value={<Moving value={res.p50} format={money} />} accent />
          <div className="flex h-36 items-end gap-0.5" aria-hidden>
            {res.bins.map((b, i) => {
              const mid = (b.x0 + b.x1) / 2;
              return (
                <div
                  key={i}
                  className={`flex-1 rounded-t transition-[height] duration-500 ease-out hover:bg-[#f3ead9] motion-reduce:transition-none ${
                    mid >= res.p10 && mid <= res.p90 ? "bg-brand-500" : "bg-[#6b4427]"
                  }`}
                  style={{ height: `${(b.count / maxCount) * 100}%` }}
                  title={`${money(b.x0)}–${money(b.x1)}: ${b.count}`}
                />
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-6">
            <Stat label={t("calc.stats.p10")} value={<Moving value={res.p10} format={money} />} />
            <Stat label={t("calc.stats.p90")} value={<Moving value={res.p90} format={money} />} />
          </div>
        </>
      }
    >
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Field label={t("calc.fields.forwardEps")} value={eps} onChange={setEps} suffix={symbol} />
        <Field label={t("calc.fields.growthMean")} value={growth} onChange={setGrowth} suffix="%" slide={[0, 40, 0.5]} />
        <Field label={t("calc.fields.growthSd")} value={growthSd} onChange={setGrowthSd} suffix="pp" slide={[0, 15, 0.5]} />
        <Field label={t("calc.fields.years")} value={years} onChange={setYears} slide={[1, 40, 1]} />
        <Field label={t("calc.fields.multipleMean")} value={mult} onChange={setMult} suffix="×" slide={[5, 50, 0.5]} />
        <Field label={t("calc.fields.multipleSd")} value={multSd} onChange={setMultSd} suffix="×" slide={[0, 20, 0.5]} />
        <Field label={t("calc.fields.requiredReturn")} value={ret} onChange={setRet} suffix="%" slide={[1, 25, 0.5]} />
        <Field label={t("calc.fields.currentPrice")} value={price} onChange={setPrice} suffix={symbol} />
      </div>
    </Shell>
  );
}
