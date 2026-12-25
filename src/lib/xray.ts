// Portfolio X-Ray — pure scoring math for the public "Radiografia" tool. Takes a
// set of holdings already enriched with a live market value (in EUR), plus the
// raw transactions, and produces a single diversification grade + the supporting
// metrics (concentration, geography, sector mix) and a list of risk flags.
//
// Everything here is side-effect-free and FX-free: the caller (PortfolioXray)
// does the network fetches and converts each holding's market value into EUR
// before calling computeXray, so this module stays trivially testable and the
// grade is deterministic for a given input.

import type { Transaction, Dividend, Interest } from "./excel-parser";
import { computeSinceInception, type SinceInception } from "./performance";

import {
  concentrationOf,
  regionForTicker,
  scoreDiversification,
  scoreToGrade,
  slicesFrom,
  type Region,
  type Slice,
} from "./xray-core";
import { canOpen, lookThrough, type Company, type FundData } from "./lookthrough";

// Re-exported so callers keep importing the X-ray's vocabulary from one place.
export { regionForTicker, scoreToGrade };
export type { Region, Slice, FundData };

export type XrayHoldingInput = {
  ticker: string;
  shares: number;
  costEur: number; // cost basis of the remaining (open) shares, EUR
  avgCostEur: number;
  realizedPlEur: number;
  /** Live market value in EUR, or null when the ticker couldn't be priced
   *  (valued at cost so it never invents a gain or a loss). */
  marketValueEur: number | null;
  currency: string | null; // quote currency, e.g. "USD"
  sector: string | null; // Yahoo sector, e.g. "Technology"
  trailingPe: number | null;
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

export type XrayInput = {
  holdings: XrayHoldingInput[];
  txns: Transaction[];
  dividends: Dividend[];
  interests: Interest[];
};

export type XrayWeight = { ticker: string; weight: number; valueEur: number };
export type FlagSeverity = "high" | "med" | "low";
export type XrayFlag = { id: string; severity: FlagSeverity; value?: number; label?: string };

export type XrayReport = {
  holdingsCount: number;
  totalValueEur: number;
  totalCostEur: number;
  unrealizedEur: number;
  sinceInception: SinceInception;
  weights: XrayWeight[]; // sorted desc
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
  weightedPe: number | null;
  peCoverage: number;
  score: number; // 0..100
  grade: string; // "A+" … "F"
  scoreParts: { concentration: number; count: number; region: number; sector: number | null };
  flags: XrayFlag[];
};

/** For the score, count what we cannot place as if it all sat in the largest
 *  region: a gap in the data may cost points but never earns any. */
function worstCaseRegions(regions: Slice[]): Slice[] {
  const unknown = regions.find((r) => r.key === "Unknown")?.weight ?? 0;
  const known = regions.filter((r) => r.key !== "Unknown");
  if (unknown === 0 || known.length === 0) return regions;
  return known.map((r, i) => (i === 0 ? { ...r, weight: r.weight + unknown } : r));
}

export function computeXray(input: XrayInput): XrayReport {
  const holdings = input.holdings;
  const n = holdings.length;

  // Value each holding: live market value when we have it, else its cost basis
  // (so an unpriceable name is weight-neutral rather than dropped, mirroring the
  // dashboard's robustness layer).
  const valueOf = (h: XrayHoldingInput): number =>
    h.marketValueEur != null ? h.marketValueEur : h.costEur;

  const totalValueEur = holdings.reduce((s, h) => s + valueOf(h), 0);
  const totalCostEur = holdings.reduce((s, h) => s + h.costEur, 0);
  const unrealizedEur = totalValueEur - totalCostEur;

  const weights: XrayWeight[] = holdings
    .map((h) => ({
      ticker: h.ticker,
      valueEur: valueOf(h),
      weight: totalValueEur > 0 ? valueOf(h) / totalValueEur : 0,
    }))
    .sort((a, b) => b.weight - a.weight);

  // Funds are measured by the companies inside them when we can see enough of
  // the fund, and as a single holding when we cannot.
  const weightOf = (h: XrayHoldingInput): number =>
    totalValueEur > 0 ? valueOf(h) / totalValueEur : 0;
  const funds: XrayFund[] = holdings
    .flatMap((h) =>
      h.fund
        ? [{ ticker: h.ticker, weight: weightOf(h), opened: canOpen(h.fund), data: h.fund }]
        : [],
    )
    .sort((a, b) => b.weight - a.weight);
  const lookedThrough = funds.some((f) => f.opened);
  const exposure = lookThrough(
    holdings.map((h) => ({ ticker: h.ticker, weight: weightOf(h), fund: h.fund })),
  );
  // A stock-only portfolio keeps its own arithmetic, position by position.
  const { hhi, effectiveN, top1, top3 } = lookedThrough
    ? exposure
    : concentrationOf(weights.map((x) => x.weight));
  const count = lookedThrough ? exposure.count : n;

  // Region mix by market value.
  const regionMap = new Map<string, number>();
  const currencySet = new Set<string>();
  for (const h of holdings) {
    // Where a fund is listed says nothing about where it invests.
    const split = h.fund
      ? (h.fund.regions ?? [{ key: "Unknown", weight: 1 }])
      : [{ key: regionForTicker(h.ticker, h.currency), weight: 1 }];
    for (const r of split) {
      regionMap.set(r.key, (regionMap.get(r.key) ?? 0) + valueOf(h) * r.weight);
    }
    if (h.currency) currencySet.add(h.currency);
  }
  const regions = slicesFrom(regionMap, totalValueEur);

  // Sector mix — only over the value we actually have a sector for.
  const sectorMap = new Map<string, number>();
  let sectorCovered = 0;
  for (const h of holdings) {
    if (h.fund && canOpen(h.fund) && h.fund.sectors.length > 0) {
      for (const s of h.fund.sectors) {
        sectorMap.set(s.key, (sectorMap.get(s.key) ?? 0) + valueOf(h) * s.weight);
      }
      sectorCovered += valueOf(h);
    } else if (h.sector) {
      sectorMap.set(h.sector, (sectorMap.get(h.sector) ?? 0) + valueOf(h));
      sectorCovered += valueOf(h);
    }
  }
  const sectorCoverage = totalValueEur > 0 ? sectorCovered / totalValueEur : 0;
  // Below 40% coverage the breakdown is more misleading than useful, so we hide
  // it (and drop it from the score) rather than show a lopsided chart.
  const sectors = sectorCoverage >= 0.4 ? slicesFrom(sectorMap, sectorCovered) : null;

  // Value-weighted harmonic mean P/E (same method as the dashboard PER card),
  // over holdings with a positive trailing P/E. Shown only with enough coverage.
  let peWeight = 0;
  let peRecip = 0;
  for (const h of holdings) {
    if (h.trailingPe != null && h.trailingPe > 0) {
      const val = valueOf(h);
      peWeight += val;
      peRecip += val / h.trailingPe;
    }
  }
  const peCoverage = totalValueEur > 0 ? peWeight / totalValueEur : 0;
  const weightedPe = peRecip > 0 && peCoverage >= 0.4 ? peWeight / peRecip : null;

  // ---- Diversification score ----------------------------------------------
  const { score, grade, parts: scoreParts } = scoreDiversification({
    effectiveN,
    count,
    regions: worstCaseRegions(regions),
    sectors,
  });

  // ---- Risk flags ----------------------------------------------------------
  const flags: XrayFlag[] = [];
  if (top1 >= 0.3) {
    flags.push({ id: "concentrated", severity: top1 >= 0.45 ? "high" : "med", value: top1 });
  }
  if (count < 5) {
    flags.push({ id: "fewHoldings", severity: count < 3 ? "high" : "med", value: count });
  }
  const topRegion = regions.find((r) => r.key !== "Unknown");
  if (topRegion && topRegion.weight >= 0.75) {
    flags.push({
      id: "regionBias",
      severity: topRegion.weight >= 0.9 ? "high" : "med",
      value: topRegion.weight,
      label: topRegion.key,
    });
  }
  if (sectors && sectors[0] && sectors[0].weight >= 0.4) {
    flags.push({
      id: "sectorBias",
      severity: sectors[0].weight >= 0.6 ? "high" : "med",
      value: sectors[0].weight,
      label: sectors[0].key,
    });
  }
  const closed = funds.filter((f) => !f.opened).length;
  if (closed > 0) flags.push({ id: "closedFunds", severity: "low", value: closed });
  const unplaced = regions.find((r) => r.key === "Unknown")?.weight ?? 0;
  if (unplaced >= 0.25) flags.push({ id: "unknownRegion", severity: "low", value: unplaced });
  // The currency a fund trades in is not the currency of what it holds.
  if (currencySet.size === 1 && n >= 4 && funds.length === 0) {
    flags.push({ id: "singleCurrency", severity: "low", label: [...currencySet][0] });
  }
  const tinyCount = weights.filter((x) => x.weight > 0 && x.weight < 0.01).length;
  if (tinyCount >= 5) {
    flags.push({ id: "manyTiny", severity: "low", value: tinyCount });
  }
  const order: Record<FlagSeverity, number> = { high: 0, med: 1, low: 2 };
  flags.sort((a, b) => order[a.severity] - order[b.severity]);

  // ---- Return / IRR (reuses the dashboard's since-inception engine) --------
  const openCost = holdings.reduce((s, h) => s + h.costEur, 0);
  const realized = holdings.reduce((s, h) => s + h.realizedPlEur, 0);
  const sinceInception = computeSinceInception({
    txns: input.txns,
    dividends: input.dividends,
    interests: input.interests,
    currentValue: totalValueEur,
    openCost,
    realized,
  });

  return {
    holdingsCount: n,
    totalValueEur,
    totalCostEur,
    unrealizedEur,
    sinceInception,
    weights,
    funds,
    lookedThrough,
    companyCount: count,
    companies: exposure.companies,
    concentration: { hhi, effectiveN, top1, top3 },
    regions,
    sectors,
    sectorCoverage,
    weightedPe,
    peCoverage,
    score,
    grade,
    scoreParts,
    flags,
  };
}
