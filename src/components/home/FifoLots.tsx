import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LocaleLink } from "@/components/LocaleLink";
import { Slider } from "@/components/Slider";
import { useArrived, useTween } from "@/hooks/useMotion";
import { matchFifo, writeOps } from "@/lib/fifo-calc";
import { useDisplayCurrency } from "@/lib/preferences";
import { money } from "./format";

// The worked example of the FIFO page (two purchases of ten), one square per
// share, matched by the calculator's own code.
const LOTS = [
  { shares: 10, price: 100 },
  { shares: 10, price: 150 },
];
const ALL = LOTS.reduce((s, l) => s + l.shares, 0);

export function FifoLots() {
  const { t } = useTranslation();
  const { currency } = useDisplayCurrency();
  const [chosen, setChosen] = useState(15);
  const [price, setPrice] = useState(200);
  const stage = useRef<HTMLDivElement>(null);
  const arrived = useArrived(stage);
  const [touched, setTouched] = useState(false);
  // The squares wait in the top row until they are seen, then drop in order.
  const sold = arrived || touched ? chosen : 0;

  const result = matchFifo([
    ...LOTS.map((l) => ({ type: "buy" as const, shares: String(l.shares), price: String(l.price) })),
    { type: "sell" as const, shares: String(sold), price: String(price) },
  ]);
  const [gain] = useTween([result.totalRealized]);

  // Only the first drop is staggered; under the slider each square is immediate.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!arrived) return;
    const id = window.setTimeout(() => setSettled(true), 1600);
    return () => window.clearTimeout(id);
  }, [arrived]);

  return (
    <div className="grid items-end gap-10 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-16">
      <div ref={stage}>
        <div className="flex gap-3 sm:gap-6">
          {LOTS.map((lot, l) => {
            const before = LOTS.slice(0, l).reduce((s, x) => s + x.shares, 0);
            return (
              <div key={l} className="min-w-0 flex-1">
                <p className="min-h-10 text-sm leading-snug text-[#fde8d3]">
                  {t("home.fifo.lot", { n: l + 1, shares: lot.shares, price: money(lot.price, currency) })}
                </p>
                <div
                  aria-hidden="true"
                  className="mt-3 grid h-28 grid-cols-10 gap-[3px] border-y border-white/25 py-2 sm:h-44 sm:gap-1.5"
                >
                  {Array.from({ length: lot.shares }, (_, i) => {
                    const gone = before + i < sold;
                    return (
                      <span key={i} className="relative h-full">
                        <span
                          className={`absolute inset-x-0 h-[44%] rounded-[3px] transition-[top,background-color] duration-500 ease-[cubic-bezier(0.3,1.25,0.5,1)] motion-reduce:transition-none ${
                            gone ? "top-[56%] bg-[#1d1510]" : "top-0 bg-[#f7e6cf]"
                          }`}
                          style={{ transitionDelay: settled || touched ? "0ms" : `${(before + i) * 55}ms` }}
                        />
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
        <ul className="mt-3 flex gap-6 text-sm text-[#fde8d3]">
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="h-3.5 w-3.5 rounded-[3px] bg-[#f7e6cf]" />
            {t("home.fifo.kept", { count: result.remainingShares })}
          </li>
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="h-3.5 w-3.5 rounded-[3px] bg-[#1d1510]" />
            {t("home.fifo.sold", { count: sold })}
          </li>
        </ul>
      </div>

      <div className="rounded-xl bg-[#1d1510] p-5 sm:p-6">
        <p className="text-sm text-[#c9bda9]">{t("home.fifo.gain")}</p>
        <p className="font-display text-5xl font-semibold tabular-nums tracking-tight text-[#f3ead9]">
          {money(gain, currency, true)}
        </p>
        <div className="mt-5 space-y-3">
          <Slider
            dark
            label={t("home.fifo.shares")}
            display={String(sold)}
            value={sold}
            min={0}
            max={ALL}
            onChange={(v) => {
              setTouched(true);
              setChosen(v);
            }}
          />
          <Slider
            dark
            label={t("home.fifo.price")}
            display={money(price, currency)}
            value={price}
            min={50}
            max={300}
            step={5}
            onChange={setPrice}
          />
        </div>
        <LocaleLink
          to={`/calculadora-fifo?ops=${writeOps([
            ...LOTS.map((l) => ({ type: "buy" as const, ...l })),
            ...(chosen > 0 ? [{ type: "sell" as const, shares: chosen, price }] : []),
          ])}`}
          className="arrow-link mt-5 inline-block text-sm text-brand-300 hover:text-brand-200"
        >
          {t("home.fifo.open")}
        </LocaleLink>
      </div>
    </div>
  );
}
