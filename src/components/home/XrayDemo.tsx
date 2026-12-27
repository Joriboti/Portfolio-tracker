import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Choice } from "@/components/Choice";
import { LocaleLink } from "@/components/LocaleLink";
import { useArrived, useTween } from "@/hooks/useMotion";
import { XRAY_EXAMPLES } from "@/lib/tool-examples";
import { concentrationOf, scoreDiversification } from "@/lib/xray-core";
import { decimal, percent } from "./format";

// Three made-up portfolios put through the X-ray's own scoring.
const KEYS = ["three", "heavy", "spread"] as const;
type Key = (typeof KEYS)[number];
const COLUMNS = 10;

const slices = (weights: readonly number[]) => weights.map((weight, i) => ({ key: String(i), weight }));

const PORTFOLIOS = XRAY_EXAMPLES.map((e) => {
  const { effectiveN } = concentrationOf([...e.weights]);
  return {
    weights: [...e.weights] as number[],
    effectiveN,
    ...scoreDiversification({
      effectiveN,
      count: e.weights.length,
      regions: slices(e.regions),
      sectors: slices(e.sectors),
    }),
  };
});

export function XrayDemo() {
  const { t } = useTranslation();
  const [key, setKey] = useState<Key>("heavy");
  const stage = useRef<HTMLDivElement>(null);
  const arrived = useArrived(stage);
  const p = PORTFOLIOS[KEYS.indexOf(key)];
  const [score, effective] = useTween(arrived ? [p.score, p.effectiveN] : [0, 1], 700);

  return (
    <div ref={stage}>
      <Choice
        label={t("home.xray.pick")}
        value={key}
        onChange={setKey}
        options={KEYS.map((k) => ({ value: k, text: t(`home.xray.${k}`) }))}
      />

      <div className="mt-8 grid grid-cols-[auto_1fr] items-end gap-6 sm:gap-10">
        <div>
          <p
            key={p.grade}
            className="grade-in font-display text-8xl font-semibold leading-[0.8] tracking-tight text-slate-900 sm:text-9xl"
          >
            {p.grade}
          </p>
          <p className="mt-5 text-sm tabular-nums text-slate-600">{t("xray.card.scoreOf", { score: Math.round(score) })}</p>
        </div>
        <div aria-hidden="true" className="flex h-44 items-end gap-1 border-b-2 border-slate-900 sm:h-56 sm:gap-2">
          {Array.from({ length: COLUMNS }, (_, i) => {
            const w = arrived ? (p.weights[i] ?? 0) : 0;
            return (
              <span key={i} className="relative flex-1 rounded-t-[3px] bg-brand-600 transition-[height] duration-700 ease-[cubic-bezier(0.2,0.9,0.3,1)] motion-reduce:transition-none"
                style={{ height: `${(w / 0.62) * 100}%`, transitionDelay: `${i * 30}ms` }}>
                {w >= 0.2 && (
                  <span className="absolute -top-6 left-1/2 -translate-x-1/2 text-xs font-semibold tabular-nums text-slate-700">
                    {percent(w, false, 0)}
                  </span>
                )}
              </span>
            );
          })}
        </div>
      </div>

      <p className="mt-6 text-lg leading-relaxed text-slate-800" aria-live="polite">
        {t(p.effectiveN > p.weights.length - 0.05 ? "home.xray.actsEqual" : "home.xray.acts", { held: p.weights.length, effective: decimal(effective) })}
      </p>
      <p className="mt-2 text-sm text-slate-500">{t("home.xray.limits")}</p>
      <LocaleLink to="/radiografia" className="arrow-link mt-5 inline-block text-sm text-brand-700 hover:text-brand-800">
        {t("home.xray.open")}
      </LocaleLink>
    </div>
  );
}
