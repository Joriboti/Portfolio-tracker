import { useMemo, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { LocaleLink } from "@/components/LocaleLink";
import { useTween } from "@/hooks/useMotion";
import { useDisplayCurrency } from "@/lib/preferences";
import { money, percent } from "./format";

// The dashboard, playable, with made-up positions of companies that have a page
// of their own. Everything else (totals, weights, returns, both lines) is worked
// out from them, so taking one out moves every figure for real.
//
// `bought` is how many months ago the position was opened. `path` is what it was
// worth over the months since, as a share of the way from cost to today's value.
const MONTHS = 24;
const POSITIONS = [
  { ticker: "GOOGL", cost: 5_600, value: 7_010, color: "#e76b1c", bought: 24, path: [0, 0.3, -0.35, 0.1, 0.55, 0.4, 1] },
  { ticker: "NVDA", cost: 4_000, value: 6_120, color: "#4a97dd", bought: 20, path: [0, 0.4, 0.15, 0.7, 0.45, 0.85, 1] },
  { ticker: "MSFT", cost: 4_100, value: 4_980, color: "#d95a87", bought: 15, path: [0, -0.5, 0.3, 0.8, 0.5, 1] },
  { ticker: "ASML", cost: 3_900, value: 3_740, color: "#c9940f", bought: 10, path: [0, -2, -4, 1.5, 1] },
  { ticker: "AAPL", cost: 2_760, value: 3_010, color: "#25a48c", bought: 5, path: [0, 0.8, -0.6, 1] },
];
type Position = (typeof POSITIONS)[number];

/** What a position was worth `ago` months back; nothing before it was bought. */
function worth(p: Position, ago: number): number {
  if (ago > p.bought) return 0;
  const at = (1 - ago / p.bought) * (p.path.length - 1);
  const i = Math.min(Math.floor(at), p.path.length - 2);
  const share = p.path[i] + (p.path[i + 1] - p.path[i]) * (at - i);
  return p.cost + (p.value - p.cost) * share;
}

/** Top of the scale: fixed, so taking a position out visibly lowers the line. */
const CEILING = 26_000;

export function DashboardDemo() {
  const { t, i18n } = useTranslation();
  const { currency } = useDisplayCurrency();
  const [out, setOut] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  /** Months ago being pointed at on the chart. */
  const [ago, setAgo] = useState(0);

  const held = useMemo(() => POSITIONS.filter((p) => !out.includes(p.ticker)), [out]);
  const lines = useMemo(() => {
    const months = Array.from({ length: MONTHS + 1 }, (_, i) => MONTHS - i);
    return {
      value: months.map((m) => held.reduce((s, p) => s + worth(p, m), 0)),
      cost: months.map((m) => held.reduce((s, p) => s + (m <= p.bought ? p.cost : 0), 0)),
    };
  }, [held]);

  const at = MONTHS - ago;
  const total = lines.value[at];
  const cost = lines.cost[at];
  const [shownTotal, shownCost] = useTween([total, cost], ago ? 120 : 450);
  const curves = useTween([...lines.value, ...lines.cost], 600);
  const today = held.reduce((s, p) => s + p.value, 0);
  const gain = shownTotal - shownCost;

  const x = (i: number) => (i / MONTHS) * 100;
  const y = (v: number) => 100 - (v / CEILING) * 100;
  const value = curves.slice(0, MONTHS + 1).map((v, i) => `${x(i)},${y(v)}`);
  // What was paid in only moves on the day of a purchase: drawn as steps.
  const paid = curves
    .slice(MONTHS + 1)
    .flatMap((v, i, all) => (i ? [`${x(i)},${y(all[i - 1])}`, `${x(i)},${y(v)}`] : [`0,${y(v)}`]));

  const when = new Intl.RelativeTimeFormat(i18n.language, { numeric: "auto" });
  const label = ago ? when.format(-ago, "month") : t("home.preview.totalValue");

  function toggle(ticker: string) {
    setOut((prev) => {
      if (prev.includes(ticker)) return prev.filter((k) => k !== ticker);
      // The last one stays: an empty portfolio has nothing to show.
      return prev.length === POSITIONS.length - 1 ? prev : [...prev, ticker];
    });
  }

  function scrub(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    // Not before the first purchase still held: there is nothing to read there.
    setAgo(Math.min(MONTHS - Math.round(share * MONTHS), Math.max(...held.map((p) => p.bought))));
  }

  return (
    <div className="overflow-hidden rounded-xl bg-[#2a1f18] ring-1 ring-white/10">
      <div className="grid lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="p-5 sm:p-8">
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
            <div>
              <p className="text-sm text-[#c9bda9] first-letter:uppercase">{label}</p>
              <p className="mt-1 font-display text-5xl font-semibold leading-none tabular-nums tracking-tight text-[#f3ead9] sm:text-6xl">
                {money(shownTotal, currency)}
              </p>
            </div>
            <dl className="flex gap-6 text-sm sm:gap-8">
              <Figure label={t("home.preview.cost")} value={money(shownCost, currency)} />
              <Figure label={t("home.preview.unrealized")} value={money(gain, currency, true)} gain={total - cost} />
              <Figure label={t("home.preview.return")} value={percent(shownCost ? gain / shownCost : 0, true)} gain={total - cost} />
            </dl>
          </div>

          <div
            className="relative mt-7 h-44 cursor-crosshair touch-pan-y sm:h-56"
            onPointerMove={scrub}
            onPointerDown={scrub}
            onPointerLeave={() => setAgo(0)}
          >
            {[10_000, 20_000].map((v) => (
              <div key={v} className="absolute inset-x-0 border-t border-white/10" style={{ top: `${y(v)}%` }}>
                <span className="absolute -top-5 left-0 text-xs tabular-nums text-[#a99e8c]">{money(v, currency)}</span>
              </div>
            ))}
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="fan-open absolute inset-0 h-full w-full overflow-visible"
              role="img"
              aria-label={t("home.live.chart")}
            >
              <polygon points={`${value.join(" ")} 100,100 0,100`} fill="#e76b1c" fillOpacity="0.2" />
              <polyline points={paid.join(" ")} fill="none" stroke="#c9bda9" strokeWidth="1.5" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
              <polyline points={value.join(" ")} fill="none" stroke="#f2802a" strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            </svg>
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 w-px bg-[#f3ead9]/50 ${ago ? "" : "opacity-0"}`}
              style={{ left: `${x(at)}%` }}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#f2802a] ring-4 ring-[#2a1f18]"
              style={{ left: `${x(at)}%`, top: `${y(curves[at])}%` }}
            />
          </div>
          <div className="mt-2 flex justify-between border-t border-white/15 pt-2 text-xs text-[#a99e8c]">
            <span>{when.format(-2, "year")}</span>
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="w-5 border-t-2 border-dotted border-[#c9bda9]" />
              {t("home.live.paid")}
            </span>
            <span>{when.format(0, "day")}</span>
          </div>
        </div>

        <div className="border-t border-white/10 p-5 sm:p-8 lg:border-l lg:border-t-0">
          <p className="text-sm text-[#c9bda9]">{t("home.live.hint")}</p>
          <div className="mt-4 flex h-8 gap-0.5 overflow-hidden rounded-md" aria-hidden="true">
            {POSITIONS.map((p) => (
              <span
                key={p.ticker}
                className="h-full transition-[flex-grow,opacity] duration-500 ease-out motion-reduce:transition-none"
                style={{
                  flex: `${out.includes(p.ticker) ? 0 : p.value} 1 0%`,
                  background: p.color,
                  opacity: focus && !out.includes(focus) && focus !== p.ticker ? 0.3 : 1,
                }}
              />
            ))}
          </div>
          <ul className="mt-3" onPointerLeave={() => setFocus(null)}>
            {POSITIONS.map((p) => {
              const on = !out.includes(p.ticker);
              const back = p.value / p.cost - 1;
              return (
                <li key={p.ticker} className="flex items-center border-t border-white/10 first:border-t-0">
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(p.ticker)}
                    onPointerEnter={() => setFocus(on ? p.ticker : null)}
                    onFocus={() => setFocus(on ? p.ticker : null)}
                    onBlur={() => setFocus(null)}
                    className="grid min-h-12 min-w-0 flex-1 grid-cols-[1.35fr_1fr_0.85fr_0.95fr] items-center gap-x-2 rounded text-left text-[13px] tabular-nums text-[#f3ead9] transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 sm:text-sm"
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <span
                        aria-hidden="true"
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 transition-colors"
                        style={{ borderColor: p.color, background: on ? p.color : "transparent" }}
                      >
                        <svg viewBox="0 0 12 12" className={`h-3 w-3 transition-transform duration-200 ${on ? "scale-100" : "scale-0"}`}>
                          <path d="m2 6.5 2.6 2.5L10 3.5" fill="none" stroke="#1d1510" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </span>
                      <span className={on ? "" : "text-[#a99e8c] line-through"}>{p.ticker}</span>
                    </span>
                    <span className={`text-right ${on ? "" : "text-[#a99e8c]"}`}>{money(p.value, currency)}</span>
                    <span className="text-right text-[#a99e8c]">{on ? percent(p.value / today) : "–"}</span>
                    <span className={`text-right font-medium ${!on ? "text-[#a99e8c]" : back >= 0 ? "text-[#7fd0a3]" : "text-[#ff9a8f]"}`}>
                      {percent(back, true)}
                    </span>
                  </button>
                  <LocaleLink
                    to={`/explore/${p.ticker.toLowerCase()}`}
                    aria-label={t("home.live.company", { ticker: p.ticker })}
                    title={t("home.live.company", { ticker: p.ticker })}
                    className="flex h-12 w-7 shrink-0 items-center justify-center rounded text-[#a99e8c] transition hover:translate-x-0.5 hover:text-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 motion-reduce:transform-none"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
                      <path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </LocaleLink>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-[#a99e8c]">{t("home.previewCaption")}</p>
        </div>
      </div>
    </div>
  );
}

function Figure({ label, value, gain }: { label: string; value: string; gain?: number }) {
  return (
    <div>
      <dt className="text-[#a99e8c]">{label}</dt>
      <dd
        className={`mt-0.5 whitespace-nowrap font-semibold tabular-nums ${
          gain == null ? "text-[#f3ead9]" : gain >= 0 ? "text-[#7fd0a3]" : "text-[#ff9a8f]"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
