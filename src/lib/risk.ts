// Where a portfolio's swings come from, holding by holding. Pure; shared with
// api/analytics.ts.

export type RiskShare = {
  ticker: string;
  weight: number;
  /** Part of the portfolio's variance this holding brings. All sum to 1; one
   *  that moves against the rest is negative. */
  share: number;
};

export type Drawdown = {
  depth: number; // 0..1
  from: string;
  to: string;
  /** Null while the portfolio is still below that peak. */
  recovered: string | null;
};

export type PortfolioRisk = { shares: RiskShare[]; drawdown: Drawdown | null };

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

/**
 * `dates` are the weekly closes; each return series has one entry fewer.
 * Weights sum to 1 and are held fixed, as in the rest of the risk card.
 */
export function portfolioRisk(
  dates: string[],
  returns: Record<string, number[]>,
  weights: Record<string, number>,
): PortfolioRisk {
  const tickers = Object.keys(returns);
  const n = dates.length - 1;
  if (n < 2 || tickers.length === 0) return { shares: [], drawdown: null };

  const total = Array.from({ length: n }, (_, i) =>
    tickers.reduce((s, t) => s + (weights[t] ?? 0) * returns[t][i], 0),
  );
  const mTotal = mean(total);
  const variance = total.reduce((s, r) => s + (r - mTotal) ** 2, 0);
  const shares =
    variance > 0
      ? tickers
          .map((ticker) => {
            const m = mean(returns[ticker]);
            const cov = returns[ticker].reduce((s, r, i) => s + (r - m) * (total[i] - mTotal), 0);
            const weight = weights[ticker] ?? 0;
            return { ticker, weight, share: (weight * cov) / variance };
          })
          .sort((a, b) => b.share - a.share)
      : [];

  let wealth = 1;
  let peak = 1;
  let peakDate = dates[0];
  let worst: Drawdown | null = null;
  let worstPeak = 0;
  total.forEach((r, i) => {
    wealth *= 1 + r;
    const date = dates[i + 1];
    if (worst && !worst.recovered && wealth >= worstPeak) worst.recovered = date;
    if (wealth >= peak) {
      peak = wealth;
      peakDate = date;
      return;
    }
    const depth = 1 - wealth / peak;
    if (depth > (worst?.depth ?? 0)) {
      worst = { depth, from: peakDate, to: date, recovered: null };
      worstPeak = peak;
    }
  });
  return { shares, drawdown: worst };
}
