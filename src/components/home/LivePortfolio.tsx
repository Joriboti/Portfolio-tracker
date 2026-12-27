import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LocaleLink } from "@/components/LocaleLink";
import { useTween } from "@/hooks/useMotion";
import { useDisplayCurrency } from "@/lib/preferences";
import { money, percent } from "./format";

// Made-up positions, of companies that have a page of their own. Everything else on the card (totals, weights, returns) is
// worked out from them, so taking one out moves every figure for real.
const POSITIONS = [
  { ticker: "GOOGL", cost: 5_600, value: 7_010, color: "#d1550f" },
  { ticker: "NVDA", cost: 4_000, value: 6_120, color: "#ef8540" },
  { ticker: "MSFT", cost: 4_100, value: 4_980, color: "#853513" },
  { ticker: "ASML", cost: 3_900, value: 3_740, color: "#b98a5e" },
  { ticker: "AAPL", cost: 2_760, value: 3_010, color: "#4b4336" },
];

export function LivePortfolio() {
  const { t } = useTranslation();
  const { currency } = useDisplayCurrency();
  const [out, setOut] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);

  const held = POSITIONS.filter((p) => !out.includes(p.ticker));
  const total = held.reduce((s, p) => s + p.value, 0);
  const cost = held.reduce((s, p) => s + p.cost, 0);
  const [shownTotal, shownCost] = useTween([total, cost]);

  function toggle(ticker: string) {
    setOut((prev) => {
      if (prev.includes(ticker)) return prev.filter((x) => x !== ticker);
      // The last one stays: an empty portfolio has nothing to show.
      return prev.length === POSITIONS.length - 1 ? prev : [...prev, ticker];
    });
  }

  return (
    <div className="rounded-xl border border-[#e0d2b8] bg-[#fffdf8] p-5 sm:p-7">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div>
          <p className="text-sm text-slate-500">{t("home.preview.totalValue")}</p>
          <p className="font-display text-4xl font-semibold tabular-nums tracking-tight text-slate-900 sm:text-5xl">
            {money(shownTotal, currency)}
          </p>
        </div>
        <dl className="flex gap-7 text-sm">
          <Figure label={t("home.preview.cost")} value={money(shownCost, currency)} />
          <Figure label={t("home.preview.unrealized")} value={money(shownTotal - shownCost, currency, true)} gain={total - cost} />
          <Figure label={t("home.preview.return")} value={percent(shownTotal / shownCost - 1, true)} gain={total - cost} />
        </dl>
      </div>

      <div className="mt-6 flex h-4 overflow-hidden rounded" aria-hidden="true">
        {POSITIONS.map((p) => (
          <span
            key={p.ticker}
            className="h-full transition-[width,opacity] duration-500 ease-out motion-reduce:transition-none"
            style={{
              width: out.includes(p.ticker) ? 0 : `${(p.value / total) * 100}%`,
              background: p.color,
              opacity: focus && !out.includes(focus) && focus !== p.ticker ? 0.3 : 1,
            }}
          />
        ))}
      </div>

      <ul className="mt-4" onPointerLeave={() => setFocus(null)}>
        {POSITIONS.map((p) => {
          const on = !out.includes(p.ticker);
          const gain = p.value / p.cost - 1;
          return (
            <li key={p.ticker} className="flex items-center border-t border-[#f0e5d1] first:border-t-0">
              <button
                type="button"
                aria-pressed={on}
                onClick={() => toggle(p.ticker)}
                onPointerEnter={() => setFocus(on ? p.ticker : null)}
                onFocus={() => setFocus(on ? p.ticker : null)}
                onBlur={() => setFocus(null)}
                className="grid min-h-12 min-w-0 flex-1 grid-cols-[1.35fr_1fr_0.85fr_0.95fr] items-center gap-x-2 rounded text-left text-[13px] sm:px-1 sm:text-sm tabular-nums text-slate-800 transition-colors hover:bg-[#faf3e6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <span className="flex items-center gap-2 font-semibold sm:gap-3">
                  <span
                    aria-hidden="true"
                    className="flex h-5 w-5 items-center justify-center rounded border-2 transition-colors"
                    style={{ borderColor: p.color, background: on ? p.color : "transparent" }}
                  >
                    <svg viewBox="0 0 12 12" className={`h-3 w-3 transition-transform duration-200 ${on ? "scale-100" : "scale-0"}`}>
                      <path d="m2 6.5 2.6 2.5L10 3.5" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                  <span className={on ? "" : "text-slate-500 line-through"}>{p.ticker}</span>
                </span>
                <span className={`text-right ${on ? "" : "text-slate-500"}`}>{money(p.value, currency)}</span>
                <span className="text-right text-slate-500">{on ? percent(p.value / total) : "–"}</span>
                <span className={`text-right font-medium ${!on ? "text-slate-500" : gain >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                  {percent(gain, true)}
                </span>
              </button>
              <LocaleLink
                to={`/explore/${p.ticker.toLowerCase()}`}
                aria-label={t("home.live.company", { ticker: p.ticker })}
                title={t("home.live.company", { ticker: p.ticker })}
                className="flex h-12 w-7 shrink-0 sm:ml-1 sm:w-9 items-center justify-center rounded text-slate-400 transition hover:translate-x-0.5 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 motion-reduce:transform-none"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
                  <path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </LocaleLink>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-sm text-slate-500">{t("home.previewCaption")}</p>
    </div>
  );
}

function Figure({ label, value, gain }: { label: string; value: string; gain?: number }) {
  return (
    <div>
      <dt className="text-slate-500">{label}</dt>
      <dd
        className={`mt-0.5 whitespace-nowrap font-semibold tabular-nums ${
          gain == null ? "text-slate-900" : gain >= 0 ? "text-emerald-700" : "text-rose-700"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
