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

import { regionForTicker, scoreToGrade, type Region, type Slice } from "./xray-core";
import { measureDiversification, type Diversification, type XrayFund } from "./diversification";
import type { FundData } from "./lookthrough";

// Re-exported so callers keep importing the X-ray's vocabulary from one place.
export { regionForTicker, scoreToGrade };
export type { Region, Slice, FundData, XrayFund };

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

export type XrayInput = {
  holdings: XrayHoldingInput[];
  txns: Transaction[];
  dividends: Dividend[];
  interests: Interest[];
};

export type FlagSeverity = "high" | "med" | "low";
export type XrayFlag = { id: string; severity: FlagSeverity; value?: number; label?: string };

export type XrayReport = Diversification & {
  holdingsCount: number;
  totalCostEur: number;
  unrealizedEur: number;
  sinceInception: SinceInception;
  weightedPe: number | null;
  peCoverage: number;
  flags: XrayFlag[];
};

export function computeXray(input: XrayInput): XrayReport {
  const holdings = input.holdings;
  const n = holdings.length;

  // Value each holding: live market value when we have it, else its cost basis
  // (so an unpriceable name is weight-neutral rather than dropped, mirroring the
  // dashboard's robustness layer).
  const valueOf = (h: XrayHoldingInput): number =>
    h.marketValueEur != null ? h.marketValueEur : h.costEur;

  const spread = measureDiversification(
    holdings.map((h) => ({
      ticker: h.ticker,
      valueEur: valueOf(h),
      currency: h.currency,
      sector: h.sector,
      fund: h.fund,
    })),
  );
  const { totalValueEur, weights, funds, regions, sectors, companyCount: count } = spread;
  const { top1 } = spread.concentration;
  const totalCostEur = holdings.reduce((s, h) => s + h.costEur, 0);
  const unrealizedEur = totalValueEur - totalCostEur;
  const currencySet = new Set(holdings.flatMap((h) => (h.currency ? [h.currency] : [])));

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
    ...spread,
    holdingsCount: n,
    totalCostEur,
    unrealizedEur,
    sinceInception,
    weightedPe,
    peCoverage,
    flags,
  };
}
