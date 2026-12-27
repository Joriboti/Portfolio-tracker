import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useArrived } from "@/hooks/useMotion";
import { formatMoney, formatPct, type Currency } from "@/lib/currency";

export type Holding = { ticker: string; value: number; weight: number; color: string };

// The whole portfolio as one bar. Pointing at a piece names it and lights its
// row; pressing it opens the row. Taking a holding out of the view (✕) shrinks
// its piece to nothing and the others share the space.
export function AllocationBar({
  holdings,
  currency,
  focus,
  onFocus,
  onOpen,
}: {
  holdings: Holding[];
  currency: Currency;
  focus: string | null;
  onFocus: (ticker: string | null) => void;
  onOpen: (ticker: string) => void;
}) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const arrived = useArrived(root);
  if (holdings.length === 0) return null;
  const on = holdings.find((h) => h.ticker === focus);
  return (
    <div ref={root} className="mb-5">
      <p className="mb-2 flex min-h-6 flex-wrap items-baseline gap-x-3 text-sm text-slate-600" aria-hidden="true">
        {on ? (
          <>
            <span className="font-semibold text-slate-900">{on.ticker}</span>
            <span className="tabular-nums">{formatPct(on.weight)}</span>
            <span className="tabular-nums">{formatMoney(on.value, currency)}</span>
          </>
        ) : (
          t("motion.holdings", { count: holdings.length })
        )}
      </p>
      <div
        className="flex h-11 gap-0.5 overflow-hidden rounded-lg transition-[clip-path] duration-1000 ease-out motion-reduce:transition-none"
        style={{ clipPath: arrived ? "inset(0 0 0 0)" : "inset(0 100% 0 0)" }}
        onPointerLeave={() => onFocus(null)}
      >
        {holdings.map((h) => (
          <button
            key={h.ticker}
            type="button"
            aria-label={t("motion.holdingOpen", { ticker: h.ticker, pct: formatPct(h.weight) })}
            onPointerEnter={() => onFocus(h.ticker)}
            onFocus={() => onFocus(h.ticker)}
            onBlur={() => onFocus(null)}
            onClick={() => onOpen(h.ticker)}
            className="h-full min-w-[3px] transition-[flex-grow,opacity] duration-500 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white motion-reduce:transition-none"
            style={{
              flex: `${h.weight} 1 0%`,
              background: h.color,
              opacity: focus && focus !== h.ticker ? 0.35 : 1,
            }}
          />
        ))}
      </div>
    </div>
  );
}
