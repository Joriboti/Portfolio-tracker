// Measures how spread out a portfolio is, opening its ETFs: weights,
// concentration, regions, sectors and the diversification grade.
//
// The one implementation behind the X-ray page, the dashboard's self-reported
// card and the broker card, so that the same portfolio gets the same grade in
// all three. The broker card is built in a serverless function, which is why
// this file must not reach the Excel parser and imports with .js extensions.

import {
  concentrationOf,
  regionForTicker,
  scoreDiversification,
  slicesFrom,
  type ScoreParts,
  type Slice,
} from "./xray-core.js";
import { canOpen, lookThrough, type Company, type FundData } from "./lookthrough.js";

export type MeasuredPosition = {
  ticker: string;
  valueEur: number;
  /** Currency the company reports in; decides the region without a suffix. */
  currency: string | null;
  sector: string | null;
  /** What it holds, when the position is a fund. */
  fund?: FundData | null;
};

/** A fund in the portfolio, and whether it was measured by what it holds. */
export type XrayFund = {
  ticker: string;
  weight: number;
  opened: boolean;
  data: FundData;
};

export type PositionWeight = { ticker: string; weight: number; valueEur: number };

export type Diversification = {
  totalValueEur: number;
  weights: PositionWeight[]; // sorted desc
  /** Funds in the portfolio, sorted desc. Empty for a stock-only one. */
  funds: XrayFund[];
  /** True when at least one fund was opened. `concentration` and `companyCount`
   *  then describe the companies underneath and are floors, not exact counts. */
  lookedThrough: boolean;
  companyCount: number;
  companies: Company[]; // sorted desc
  concentration: { hhi: number; effectiveN: number; top1: number; top3: number };
  regions: Slice[]; // sorted desc, weights sum to 1; may include "Unknown"
  sectors: Slice[] | null; // null when sector coverage is too thin to trust
  sectorCoverage: number;
  score: number; // 0..100
  grade: string; // "A+" … "F"
  scoreParts: ScoreParts;
};

/** For the score, count what we cannot place as if it all sat in the largest
 *  region: a gap in the data may cost points but never earns any. */
function worstCaseRegions(regions: Slice[]): Slice[] {
  const unknown = regions.find((r) => r.key === "Unknown")?.weight ?? 0;
  const known = regions.filter((r) => r.key !== "Unknown");
  if (unknown === 0 || known.length === 0) return regions;
  return known.map((r, i) => (i === 0 ? { ...r, weight: r.weight + unknown } : r));
}

export function measureDiversification(positions: MeasuredPosition[]): Diversification {
  const totalValueEur = positions.reduce((s, p) => s + p.valueEur, 0);

  const weights: PositionWeight[] = positions
    .map((p) => ({
      ticker: p.ticker,
      valueEur: p.valueEur,
      weight: totalValueEur > 0 ? p.valueEur / totalValueEur : 0,
    }))
    .sort((a, b) => b.weight - a.weight);

  // Funds are measured by the companies inside them when we can see enough of
  // the fund, and as a single holding when we cannot.
  const weightOf = (p: MeasuredPosition): number =>
    totalValueEur > 0 ? p.valueEur / totalValueEur : 0;
  const funds: XrayFund[] = positions
    .flatMap((p) =>
      p.fund
        ? [{ ticker: p.ticker, weight: weightOf(p), opened: canOpen(p.fund), data: p.fund }]
        : [],
    )
    .sort((a, b) => b.weight - a.weight);
  const lookedThrough = funds.some((f) => f.opened);
  const exposure = lookThrough(
    positions.map((p) => ({ ticker: p.ticker, weight: weightOf(p), fund: p.fund })),
  );
  // A stock-only portfolio keeps its own arithmetic, position by position.
  const { hhi, effectiveN, top1, top3 } = lookedThrough
    ? exposure
    : concentrationOf(weights.map((x) => x.weight));
  const count = lookedThrough ? exposure.count : positions.length;

  // Region mix by market value.
  const regionMap = new Map<string, number>();
  for (const p of positions) {
    // Where a fund is listed says nothing about where it invests.
    const split = p.fund
      ? (p.fund.regions ?? [{ key: "Unknown", weight: 1 }])
      : [{ key: regionForTicker(p.ticker, p.currency), weight: 1 }];
    for (const r of split) {
      regionMap.set(r.key, (regionMap.get(r.key) ?? 0) + p.valueEur * r.weight);
    }
  }
  const regions = slicesFrom(regionMap, totalValueEur);

  // Sector mix — only over the value we actually have a sector for.
  const sectorMap = new Map<string, number>();
  let sectorCovered = 0;
  for (const p of positions) {
    if (p.fund && canOpen(p.fund) && p.fund.sectors.length > 0) {
      for (const s of p.fund.sectors) {
        sectorMap.set(s.key, (sectorMap.get(s.key) ?? 0) + p.valueEur * s.weight);
      }
      sectorCovered += p.valueEur;
    } else if (p.sector) {
      sectorMap.set(p.sector, (sectorMap.get(p.sector) ?? 0) + p.valueEur);
      sectorCovered += p.valueEur;
    }
  }
  const sectorCoverage = totalValueEur > 0 ? sectorCovered / totalValueEur : 0;
  // Below 40% coverage the breakdown is more misleading than useful, so we hide
  // it (and drop it from the score) rather than show a lopsided chart.
  const sectors = sectorCoverage >= 0.4 ? slicesFrom(sectorMap, sectorCovered) : null;

  const { score, grade, parts: scoreParts } = scoreDiversification({
    effectiveN,
    count,
    regions: worstCaseRegions(regions),
    sectors,
  });

  return {
    totalValueEur,
    weights,
    funds,
    lookedThrough,
    companyCount: count,
    companies: exposure.companies,
    concentration: { hhi, effectiveN, top1, top3 },
    regions,
    sectors,
    sectorCoverage,
    score,
    grade,
    scoreParts,
  };
}
