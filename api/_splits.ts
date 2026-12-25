// Stock splits of a quoted symbol, from Yahoo's chart events. NOT a route.

export type Split = { date: string; ratio: number };

type YahooSplitClient = {
  chart: (
    symbol: string,
    opts: { period1: Date; period2: Date; interval: string; events?: string },
    m?: { validateResult?: boolean },
  ) => Promise<{
    events?: { splits?: Array<{ date?: Date | string; numerator?: number; denominator?: number }> };
  }>;
};

/**
 * The share ratio of a real split (2, 10, 1.5, 0.1…), or null.
 *
 * Yahoo files spin-offs under the same event with the price adjustment as the
 * ratio: AT&T 1.324, GE 1.253, Dell 1.973. Nobody's share count changed there,
 * so nothing per share may be scaled by it. Alphabet's 2014 class C issue comes
 * as 1.998 and is a two-for-one, hence the tolerance.
 */
export function splitRatio(numerator: number, denominator: number): number | null {
  const r = numerator / denominator;
  if (!Number.isFinite(r) || r <= 0 || r === 1) return null;
  const up = r > 1 ? r : 1 / r;
  const whole = Math.abs(up - 1.5) < 0.0075 ? 1.5 : Math.round(up);
  if (whole < 1.5 || Math.abs(up - whole) > 0.005 * whole) return null;
  return r > 1 ? whole : 1 / whole;
}

/**
 * Splits of the ordinary share that the quoted ADR did not follow, so that
 * Yahoo has no event for them. Toyota split five for one and its ADR went from
 * two shares to ten the same day: filings from before are per old share.
 */
export const HOME_SPLITS: Record<string, Split[]> = {
  TM: [{ date: "2021-10-01", ratio: 5 }],
  // Eight for one before listing in Hong Kong; the ADR went from one to eight.
  BABA: [{ date: "2019-07-30", ratio: 8 }],
};

/** What a share count stated on `date` has to be multiplied by today. */
export function splitFactorSince(splits: Split[], date: string): number {
  return splits.reduce((f, s) => (s.date > date ? f * s.ratio : f), 1);
}

/** Null when Yahoo could not be asked, which is not the same as no splits. */
export async function fetchSplits(
  yahoo: YahooSplitClient,
  symbol: string,
): Promise<Split[] | null> {
  try {
    const r = await yahoo.chart(
      symbol,
      { period1: new Date("2005-01-01"), period2: new Date(), interval: "3mo", events: "split" },
      { validateResult: false },
    );
    const out: Split[] = [];
    for (const s of r.events?.splits ?? []) {
      const ratio = splitRatio(Number(s.numerator), Number(s.denominator));
      const d = new Date(s.date ?? "");
      if (ratio == null || Number.isNaN(d.getTime())) continue;
      out.push({ date: d.toISOString().slice(0, 10), ratio });
    }
    return out;
  } catch {
    return null;
  }
}
