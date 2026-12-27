import { useDeferredValue, useMemo, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { Choice } from "@/components/Choice";
import { LocaleLink } from "@/components/LocaleLink";
import { Slider } from "@/components/Slider";
import { useTween } from "@/hooks/useMotion";
import { projectMonteCarlo } from "@/lib/forecast";
import { useDisplayCurrency } from "@/lib/preferences";
import { ETF_EXAMPLES } from "@/lib/tool-examples";
import { money } from "./format";

// The ETF simulator, small enough to play with on the home page. Same engine,
// same number of scenarios and same seed as /forecast, so both give the same
// answer to the same question.

const RISKS = ["conservative", "balanced", "aggressive"] as const;
type Risk = (typeof RISKS)[number];

const START = 10_000;
/** Every curve is redrawn on this many points so it can glide to a new shape. */
const POINTS = 41;

function resample(series: number[]): number[] {
  return Array.from({ length: POINTS }, (_, i) => {
    const at = (i / (POINTS - 1)) * (series.length - 1);
    const lo = Math.floor(at);
    const hi = Math.min(series.length - 1, lo + 1);
    return series[lo] + (series[hi] - series[lo]) * (at - lo);
  });
}

/** The next round figure up, so the scale holds still while you drag a little. */
function ceiling(v: number): number {
  const unit = Math.pow(10, Math.floor(Math.log10(v)));
  return unit * ([1, 1.5, 2, 3, 4, 6, 8, 10].find((m) => m * unit >= v) ?? 10);
}

const round = (v: number) => Math.round(v / 100) * 100;

export function FutureFan() {
  const { t } = useTranslation();
  const { currency } = useDisplayCurrency();
  const [monthly, setMonthly] = useState(200);
  const [years, setYears] = useState(20);
  const [risk, setRisk] = useState<Risk>("balanced");
  const [hoverYear, setHoverYear] = useState<number | null>(null);

  const input = useDeferredValue(`${monthly}|${years}|${risk}`);
  const mc = useMemo(() => {
    const [amount, span, level] = input.split("|");
    const example = ETF_EXAMPLES[RISKS.indexOf(level as Risk)];
    return projectMonteCarlo({
      startValue: START,
      years: Number(span),
      assets: [
        {
          id: "portfolio",
          weight: 1,
          expectedReturn: example.ret / 100,
          volatility: example.vol / 100,
          ter: example.ter / 100,
        },
      ],
      correlation: [[1]],
      contribution: { amount: Number(amount), frequency: "monthly" },
      rebalance: "none",
      runs: 1500,
      seed: 12345,
    });
  }, [input]);

  const last = mc.years.length - 1;
  const year = Math.min(hoverYear ?? last, last);
  const top = ceiling(mc.terminal.p90);

  const drawn = useTween([
    top,
    ...resample(mc.p10),
    ...resample(mc.p50),
    ...resample(mc.p90),
    ...resample(mc.invested),
  ]);
  const [scale, ...rest] = drawn;
  const curve = (n: number) =>
    rest.slice(n * POINTS, (n + 1) * POINTS).map((v, i) => `${(i / (POINTS - 1)) * 100},${100 - (v / scale) * 100}`);
  const [low, mid, high, invested] = [0, 1, 2, 3].map(curve);

  const figures = [mc.p50[year], mc.p10[year], mc.p90[year], mc.invested[year]];
  const gliding = useTween(figures, 300);
  // While scrubbing, the figures must be the ones of the year under the pointer.
  const [median, from, to, paidIn] = hoverYear == null ? gliding : figures;
  const at = (series: number[]) => `${(series[year] / top) * 100}%`;

  function scrub(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    setHoverYear(Math.round(x * last));
  }

  return (
    <>
      <div className="relative">
        <div className="mx-auto max-w-6xl px-4 lg:pb-8">
          <div className="lg:max-w-[22rem]">
            <h2 className="font-sans text-base font-medium text-[#c9bda9]">
              {t("home.fan.title", { amount: money(START, currency) })}
            </h2>
            <p className="mt-1 font-display text-5xl font-semibold tabular-nums tracking-tight text-[#f3ead9]">
              {money(round(median), currency)}
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-[#c9bda9]">
              {t("home.fan.range", {
                count: year,
                low: money(round(from), currency),
                high: money(round(to), currency),
                invested: money(round(paidIn), currency),
              })}
            </p>
            <div className="mt-4 space-y-2">
              <Slider
                dark
                label={t("home.fan.monthly")}
                display={money(monthly, currency)}
                value={monthly}
                min={0}
                max={1000}
                step={25}
                onChange={setMonthly}
              />
              <Slider
                dark
                label={t("home.fan.years")}
                display={String(years)}
                value={years}
                min={5}
                max={40}
                onChange={setYears}
              />
              <Choice
                dark
                label={t("home.fan.risk")}
                value={risk}
                onChange={setRisk}
                options={RISKS.map((r) => ({ value: r, text: t(`forecast.preset.${r}`) }))}
              />
            </div>
          </div>
        </div>

        <div
          className="relative mt-8 h-60 touch-pan-y sm:h-80 lg:absolute lg:inset-y-0 lg:right-0 lg:left-[calc(max(0px,(100vw-72rem)/2)+26rem)] lg:mt-0 lg:h-auto"
          onPointerMove={scrub}
          onPointerDown={scrub}
          onPointerLeave={() => setHoverYear(null)}
        >
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="fan-open absolute inset-0 h-full w-full"
            role="img"
            aria-label={t("home.fan.chart")}
          >
            <polygon points={[...high, ...[...low].reverse()].join(" ")} fill="#e76b1c" fillOpacity="0.28" />
            <polyline
              points={invested.join(" ")}
              fill="none"
              stroke="#c9bda9"
              strokeWidth="1.5"
              strokeDasharray="3 5"
              vectorEffect="non-scaling-stroke"
            />
            <polyline
              points={mid.join(" ")}
              fill="none"
              stroke="#f2802a"
              strokeWidth="3"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {hoverYear == null ? (
            <div
              aria-hidden="true"
              className="fan-labels pointer-events-none absolute inset-0 text-sm font-semibold tabular-nums"
            >
              {[mc.p90, mc.p50, mc.p10].map((s, i) => (
                <span
                  key={i}
                  className={`absolute right-0 rounded-l bg-[#1d1510]/80 py-0.5 pl-2 pr-4 transition-[bottom] duration-500 ease-out motion-reduce:transition-none ${
                    i === 1 ? "text-[#f59a52]" : "text-[#f3ead9]"
                  }`}
                  style={{ bottom: `calc(${at(s)} - 0.75rem)` }}
                >
                  {money(round(s[last]), currency)}
                </span>
              ))}
            </div>
          ) : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-px bg-[#f3ead9]/50"
              style={{ left: `${(year / last) * 100}%` }}
            >
              {[mc.p90, mc.p50, mc.p10].map((s, i) => (
                <span
                  key={i}
                  className={`absolute left-0 h-3 w-3 -translate-x-1/2 translate-y-1/2 rounded-full ${i === 1 ? "bg-[#f2802a]" : "bg-[#f3ead9]"}`}
                  style={{ bottom: at(s) }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-wrap items-baseline justify-between gap-x-8 gap-y-2 px-4 py-4 text-sm text-[#a99e8c]">
          <p className="max-w-2xl">{t("home.fan.limits")}</p>
          <LocaleLink
            to={`/forecast?monthly=${monthly}&years=${years}&risk=${risk}`}
            className="arrow-link text-brand-300 hover:text-brand-200"
          >
            {t("home.fan.open")}
          </LocaleLink>
        </div>
      </div>
    </>
  );
}
