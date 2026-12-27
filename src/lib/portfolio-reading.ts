// The dashboard's reading of a portfolio: which holdings sit below their own
// averages, what the money is really in, and which positions made or lost it.
// Pure; the figures per holding come from ?signals= (src/lib/signals.ts).

import { measureDiversification, type Diversification } from "./diversification";
import { withCountries } from "./etf-index";
import { ratingVerdict, trendVerdict, type HoldingSignals } from "./signals";

export type ReadingHolding = {
  ticker: string;
  /** Market value in the display currency, or null when there is no price. */
  value: number | null;
  cost: number;
};

export type SignalRow = { ticker: string; weight: number; signals: HoldingSignals };
export type Tally = {
  below: number;
  measured: number;
  /** Portfolio weight of the ones below. */
  weight: number;
};
export type Mover = { ticker: string; pl: number; /** Of the total cost. */ points: number };

export type PortfolioReading = {
  rows: SignalRow[]; // by weight, only holdings with something to compare
  rating: Tally;
  trend: Tally;
  spread: Diversification | null;
  gains: Mover[]; // largest first
  losses: Mover[]; // largest loss first
};

const MOVERS = 3;

export function readPortfolio(
  holdings: ReadingHolding[],
  signals: Record<string, HoldingSignals | null>,
): PortfolioReading {
  const valued = holdings.map((h) => ({ ...h, worth: h.value ?? h.cost }));
  const total = valued.reduce((s, h) => s + h.worth, 0);
  const weightOf = (worth: number) => (total > 0 ? worth / total : 0);

  const rows = valued
    .flatMap((h) => {
      const s = signals[h.ticker];
      return s && (s.trend || s.rating)
        ? [{ ticker: h.ticker, weight: weightOf(h.worth), signals: s }]
        : [];
    })
    .sort((a, b) => b.weight - a.weight);

  const tally = (isBelow: (s: HoldingSignals) => boolean | null): Tally => {
    const out = { below: 0, measured: 0, weight: 0 };
    for (const r of rows) {
      const below = isBelow(r.signals);
      if (below == null) continue;
      out.measured++;
      if (below) {
        out.below++;
        out.weight += r.weight;
      }
    }
    return out;
  };

  const priced = holdings.flatMap((h) =>
    h.value != null && h.cost > 0 ? [{ ticker: h.ticker, pl: h.value - h.cost, cost: h.cost }] : [],
  );
  const cost = priced.reduce((s, h) => s + h.cost, 0);
  const movers = priced.map((h) => ({ ticker: h.ticker, pl: h.pl, points: h.pl / cost }));

  return {
    rows,
    rating: tally((s) => s.rating && ratingVerdict(s.rating) === "below"),
    trend: tally((s) => s.trend && trendVerdict(s.trend) === "below"),
    spread:
      total > 0 && valued.some((h) => signals[h.ticker])
        ? measureDiversification(
            valued
              .filter((h) => h.worth > 0)
              .map((h) => {
                const s = signals[h.ticker];
                return {
                  ticker: s?.symbol ?? h.ticker,
                  valueEur: h.worth, // any single currency: only weights are read
                  currency: s?.currency ?? null,
                  sector: s?.sector ?? null,
                  fund: s?.fund ? withCountries(s.symbol, s.fund) : null,
                };
              }),
          )
        : null,
    gains: movers.filter((m) => m.pl > 0).sort((a, b) => b.pl - a.pl).slice(0, MOVERS),
    losses: movers.filter((m) => m.pl < 0).sort((a, b) => a.pl - b.pl).slice(0, MOVERS),
  };
}
