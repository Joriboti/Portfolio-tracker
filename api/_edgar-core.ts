import type { StatementMetrics } from "./_statements-core.js";
import { splitFactorSince, type Split } from "./_splits.js";

// SEC EDGAR deep-history backfill for the company dashboard. US filers only.
// NOT a route (underscore prefix); dynamically imported by _statements-core
// behind `?statements=T&backfill=edgar` (explicit trigger — companyfacts is
// multi-MB, kept off the hot path). Produces rows in the SAME StatementMetrics
// shape as the Yahoo path so they upsert into `financial_statements` and the
// existing charts just gain history.
//
// The extraction leans on SEC "frames" — calendar-aligned, cross-filing-
// deduped period buckets the SEC publishes on each fact:
//   • CY{YYYY}Q{n}   → a 3-month flow value (income/cash-flow), keyed by end
//   • CY{YYYY}       → a full fiscal-year flow value (labelled by fiscal year)
//   • CY{YYYY}Q{n}I  → an instant (balance-sheet) value at a quarter end
// Companies never file a standalone fiscal-Q4 3-month period (the 10-K only
// carries the full year), so one calendar quarter per year is missing from the
// framed flow set. We DERIVE it: fiscal Q4 = annual − (the 3 framed quarters
// whose period falls inside that fiscal year). This is exact for additive USD
// flows and a negligible approximation for diluted EPS.
//
// Sign convention matches the Yahoo path: capex / dividends / buybacks are
// stored as negative outflows; fcf = ocf + capex.

/* eslint-disable @typescript-eslint/no-explicit-any */

const Q_FRAME = /^CY(\d{4})Q([1-4])$/;
const A_FRAME = /^CY(\d{4})$/;
const QI_FRAME = /^CY(\d{4})Q([1-4])I$/;

// Foreign private issuers file a 20-F under IFRS, so their facts live in
// `ifrs-full` rather than `us-gaap` — TSM, NVO, SHEL and SAP between them had
// not one readable fact while this list was the two US taxonomies. Order is
// preference order for a concept name present in both (GrossProfit is).
const NAMESPACES = ["us-gaap", "ifrs-full", "dei"] as const;

function bags(facts: Facts): Facts[] {
  return NAMESPACES.map((ns) => facts?.facts?.[ns]).filter(Boolean);
}

const CCY = /^[A-Z]{3}$/;

/**
 * The currency the filer actually reports in.
 *
 * Every unit in this file used to be the literal "USD", which silently
 * excluded every filer that reports in anything else: ASML tags plain
 * us-gaap concepts but in EUR, so the backfill found nothing for it and the
 * chart fell back to Yahoo's five quarters.
 *
 * Picked by weight of evidence rather than from a single concept — a filer
 * that also tags a convenience translation (TSM publishes both TWD and USD)
 * must not be read half in one currency and half in the other. USD when
 * nothing says otherwise.
 */
export function reportingCurrency(facts: Facts): string {
  const counts = new Map<string, number>();
  for (const bag of bags(facts)) {
    for (const concept of Object.keys(bag)) {
      const units = bag[concept]?.units;
      if (!units) continue;
      for (const u of Object.keys(units)) {
        // "EUR" and "EUR/shares" are the same evidence about one filer.
        const code = u.split("/")[0];
        if (!CCY.test(code) || !Array.isArray(units[u])) continue;
        counts.set(code, (counts.get(code) ?? 0) + units[u].length);
      }
    }
  }
  let best = "USD";
  let bestN = 0;
  for (const [code, n] of counts) {
    if (n > bestN) {
      best = code;
      bestN = n;
    }
  }
  return best;
}

type Facts = any;
/**
 * Per-share facts restated for the splits that came after they were filed.
 *
 * A filing states its figures on the share count of the day it was filed, and
 * is never touched again. Netflix's 2024 quarters say 5.40 where the 2025 ones,
 * after a ten-for-one, say 0.72. It has to be done here, fact by fact and by
 * FILING date: the same quarter repeated as a comparative in a later filing is
 * already restated, and a fourth quarter derived as year minus three quarters
 * is nonsense when the two sides count shares differently (Alphabet earned
 * "-33.47" in one of its best quarters).
 */
export function restatePerShare(facts: Facts, splits: Split[]): Facts {
  if (splits.length === 0) return facts;
  const out: Facts = { ...facts, facts: { ...facts?.facts } };
  for (const ns of NAMESPACES) {
    const bag = facts?.facts?.[ns];
    if (!bag) continue;
    const next: Facts = { ...bag };
    for (const concept of PER_SHARE_CONCEPTS) {
      const units = bag[concept]?.units;
      if (!units) continue;
      const restated: Facts = {};
      for (const unit of Object.keys(units)) {
        restated[unit] = Array.isArray(units[unit])
          ? units[unit].map((p: any) =>
              typeof p?.val === "number" && p.filed
                ? { ...p, val: p.val / splitFactorSince(splits, String(p.filed)) }
                : p,
            )
          : units[unit];
      }
      next[concept] = { ...bag[concept], units: restated };
    }
    out.facts[ns] = next;
  }
  return out;
}

type Filing = { val: number; filed: string };
type FramedPoint = {
  start?: string;
  end: string;
  val: number;
  filed?: string;
  concept?: string;
  /** Every filing that states this period, not only the last one. */
  filings?: Filing[];
};

export type EdgarRow = {
  periodEnd: string;
  periodType: "q" | "a";
  metrics: StatementMetrics;
};

// Collect the framed points matching `re` for the first concept that provides
// them, keyed by their period-end date (dedupes restatements — the SEC frame
// already resolves to one value per calendar period).
function pickFramed(
  facts: Facts,
  concepts: string[],
  unit: string,
  re: RegExp,
): Map<string, FramedPoint> {
  const byEnd = new Map<string, FramedPoint>();
  const namespaces = bags(facts);
  for (const concept of concepts) {
    for (const bag of namespaces) {
      const arr = bag?.[concept]?.units?.[unit];
      if (!Array.isArray(arr)) continue;
      for (const p of arr) {
        if (!p?.frame || typeof p.val !== "number" || !re.test(p.frame)) continue;
        if (!byEnd.has(p.end)) {
          byEnd.set(p.end, {
            start: p.start,
            end: p.end,
            val: p.val,
            filed: String(p.filed ?? ""),
            concept,
          });
        }
      }
    }
  }
  return byEnd;
}

const DAY = 24 * 3600 * 1000;

/** 3, 6, 9 or 12 if the span is that many months (±5 days), else null. */
function periodMonths(start: string, end: string): 3 | 6 | 9 | 12 | null {
  const days = (Date.parse(end) - Date.parse(start)) / DAY;
  if (days > 84 && days < 97) return 3;
  if (days > 176 && days < 189) return 6;
  if (days > 268 && days < 281) return 9;
  if (days > 359 && days < 372) return 12;
  return null;
}

/**
 * Every duration fact for the first concept that has any, deduped on
 * (start, end) keeping the most recently FILED value so a restatement wins.
 *
 * Unlike pickFramed this keeps the UNFRAMED points, which is the whole point:
 * see ytdQuarters.
 */
function durationFacts(
  facts: Facts,
  concepts: string[],
  unit: string,
): FramedPoint[] {
  const namespaces = bags(facts);
  for (const concept of concepts) {
    const best = new Map<string, FramedPoint & { filed: string; filings: Filing[] }>();
    for (const bag of namespaces) {
      const arr = bag?.[concept]?.units?.[unit];
      if (!Array.isArray(arr)) continue;
      for (const p of arr) {
        if (typeof p.val !== "number" || !p.start || !p.end) continue;
        const key = `${p.start}|${p.end}`;
        const filed = String(p.filed ?? "");
        const cur = best.get(key);
        if (!cur) {
          const filings = [{ val: p.val, filed }];
          best.set(key, { start: p.start, end: p.end, val: p.val, filed, filings });
          continue;
        }
        cur.filings.push({ val: p.val, filed });
        if (filed > cur.filed) {
          cur.val = p.val;
          cur.filed = filed;
        }
      }
    }
    if (best.size > 0) return [...best.values()];
  }
  return [];
}

/**
 * The fourth quarter, given the year and the first nine months.
 *
 * After a spin-off the next annual reports restate past years without the
 * business that left, but nobody restates their quarters. IBM's 2019 went from
 * 77.1bn to 57.7bn when Kyndryl left, and taking three full quarters from the
 * smaller year gave a fourth of 2.3bn (reported: 21.8bn). So when the year was
 * restated, the figure in the first annual report after those nine months is
 * tried too, and the one that looks more like the other quarters wins: a first
 * report can also be the wrong one (a sign slip at Lilly).
 */
function fourthQuarter(year: FramedPoint, nineMonths: number, stated: string): number {
  const last = year.val - nineMonths;
  const first = [...(year.filings ?? [])]
    .sort((a, b) => a.filed.localeCompare(b.filed))
    .find((f) => f.filed >= stated);
  if (!stated || !first || Math.abs(first.val - year.val) <= 0.01 * Math.abs(year.val)) {
    return last;
  }
  const usual = nineMonths / 3;
  const matched = first.val - nineMonths;
  return Math.abs(matched - usual) < Math.abs(last - usual) ? matched : last;
}

/** When the figure we hold for a period was first filed. */
function firstStated(p: FramedPoint | undefined): string {
  const same = (p?.filings ?? []).filter((f) => f.val === p!.val).map((f) => f.filed);
  return same.sort()[0] ?? "";
}

/**
 * Drops three-month facts that carry the whole year's amount. Oracle tags its
 * fourth quarter that way (39.5bn, for a quarter of 11.1bn).
 */
function withoutMistaggedYears(q: Map<string, FramedPoint>, dur: FramedPoint[]) {
  for (const d of dur) {
    if (periodMonths(d.start!, d.end) !== 12 || Math.abs(d.val) < 1e6) continue;
    const quarter = q.get(d.end);
    if (quarter && d.filings?.some((f) => f.val === quarter.val)) q.delete(d.end);
  }
}

/**
 * Quarters recovered from year-to-date chains.
 *
 * Cash-flow and several income-statement items are filed CUMULATIVELY from the
 * fiscal year start — 3, then 6, then 9, then 12 months — and the SEC only
 * frames the first of those as a calendar quarter. Reading framed points alone
 * therefore yields ONE cash-flow quarter per year: Apple had 140 quarters on
 * file and operating cash flow on 22 of them, which is what put the holes in
 * the free-cash-flow chart.
 *
 * Facts sharing a `start` are one YTD chain, so consecutive differences along
 * it are the individual quarters. Only spans that really are 3/6/9/12 months
 * take part, and a 3-month gap between the two ends is required before a
 * difference is trusted — an interrupted chain yields nothing rather than a
 * wrong bar.
 */
function ytdQuarters(
  dur: FramedPoint[],
  sign: number,
  asFiled: boolean,
): Map<string, number> {
  const out = new Map<string, number>();
  const byStart = new Map<string, FramedPoint[]>();
  for (const d of dur) {
    const list = byStart.get(d.start!);
    if (list) list.push(d);
    else byStart.set(d.start!, [d]);
  }
  for (const chain of byStart.values()) {
    chain.sort((x, y) => x.end.localeCompare(y.end));
    let prev: FramedPoint | null = null;
    for (const cur of chain) {
      const months = periodMonths(cur.start!, cur.end);
      if (months == null) {
        prev = null;
        continue;
      }
      if (months === 3) {
        out.set(cur.end, cur.val * sign);
      } else if (prev && periodMonths(prev.end, cur.end) === 3) {
        const quarter =
          asFiled && months === 12
            ? fourthQuarter(cur, prev.val, firstStated(prev))
            : cur.val - prev.val;
        out.set(cur.end, quarter * sign);
      }
      prev = cur;
    }
  }
  return out;
}

// Framed 3-month quarters, then the YTD-derived ones, then the derived fiscal
// Q4 (annual − 3 inner quarters). Framed values are authoritative — the SEC has
// already deduped them across filings — so they are never overwritten.
function flowSeries(
  facts: Facts,
  concepts: string[],
  unit: string,
  sign: number,
  /** False reproduces the reader before fourthQuarter; see corrections. */
  asFiled = true,
): Map<string, number> {
  const q = pickFramed(facts, concepts, unit, Q_FRAME);
  const a = pickFramed(facts, concepts, unit, A_FRAME);
  const dur = durationFacts(facts, concepts, unit);
  const mistagged = new Set<string>();
  if (asFiled) {
    const all = [...q.keys()];
    withoutMistaggedYears(q, dur);
    for (const end of all) if (!q.has(end)) mistagged.add(end);
  }
  const out = new Map<string, number>();
  for (const [end, p] of q) out.set(end, p.val * sign);
  for (const [end, v] of ytdQuarters(dur, sign, asFiled)) {
    if (!out.has(end) && !mistagged.has(end)) out.set(end, v);
  }
  for (const ap of a.values()) {
    if (!ap.start || out.has(ap.end)) continue;
    const inside = [...out.entries()].filter(
      ([end]) => end > ap.start! && end <= ap.end,
    );
    if (inside.length === 3) {
      const sum = inside.reduce((t, [, v]) => t + v, 0);
      let quarter = ap.val * sign - sum;
      if (asFiled) {
        const same = durationFacts(facts, [ap.concept!], unit);
        const year = same.find((d) => d.start === ap.start && d.end === ap.end);
        const stated = inside.map(([end]) =>
          firstStated(same.find((d) => d.end === end && periodMonths(d.start!, end) === 3)),
        );
        if (year) quarter = fourthQuarter(year, sum * sign, stated.sort().at(-1) ?? "") * sign;
      }
      out.set(ap.end, quarter);
    }
  }
  return out;
}

function annualFlow(
  facts: Facts,
  concepts: string[],
  unit: string,
  sign: number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [end, p] of pickFramed(facts, concepts, unit, A_FRAME)) {
    out.set(end, p.val * sign);
  }
  return out;
}

function instantSeries(
  facts: Facts,
  concepts: string[],
  unit: string,
  sign: number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [end, p] of pickFramed(facts, concepts, unit, QI_FRAME)) {
    out.set(end, p.val * sign);
  }
  return out;
}

// Which XBRL unit a metric is measured in. Resolved against the filer's
// reporting currency rather than written out, so one config serves a filer
// reporting in USD, EUR or TWD.
type UnitKind = "money" | "perShare" | "shares";

type MetricCfg = {
  key: keyof StatementMetrics;
  concepts: string[];
  unit?: UnitKind;
  sign?: number;
};

function unitFor(kind: UnitKind, ccy: string): string {
  if (kind === "shares") return "shares";
  return kind === "perShare" ? `${ccy}/shares` : ccy;
}

// Additive flows (income statement + cash flow). Concept lists are ordered by
// preference; the first that yields framed data wins (ASC 606 renamed several).
// Each list runs us-gaap names first, then the ifrs-full names for the same
// line — a filer tags one taxonomy or the other, never both, so appending the
// IFRS spelling can only fill a period that would otherwise be empty.
const FLOW: MetricCfg[] = [
  {
    key: "revenue",
    concepts: [
      "RevenueFromContractWithCustomerExcludingAssessedTax",
      "Revenues",
      "SalesRevenueNet",
      "RevenueFromContractsWithCustomers",
      "Revenue",
    ],
  },
  {
    key: "netIncome",
    concepts: ["NetIncomeLoss", "ProfitLossAttributableToOwnersOfParent", "ProfitLoss"],
  },
  {
    key: "operatingIncome",
    concepts: ["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"],
  },
  { key: "grossProfit", concepts: ["GrossProfit"] },
  { key: "rnd", concepts: ["ResearchAndDevelopmentExpense"] },
  {
    key: "sga",
    concepts: [
      "SellingGeneralAndAdministrativeExpense",
      "GeneralAndAdministrativeExpense",
      "AdministrativeExpense",
    ],
  },
  {
    key: "ocf",
    concepts: [
      "NetCashProvidedByUsedInOperatingActivities",
      "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
      "CashFlowsFromUsedInOperatingActivities",
    ],
  },
  // Capex has no single concept: retailers tag productive assets, oil and gas
  // tag exploration and development, telecoms and utilities their own. With
  // only the first of these, ten of the largest US companies on the site had
  // 70 quarters of operating cash flow and 5 of free cash flow — the whole
  // series was being lost on the capex half of ocf + capex. First list that
  // yields data wins, so a company is never a mix of two definitions.
  {
    key: "capex",
    concepts: [
      "PaymentsToAcquirePropertyPlantAndEquipment",
      "PaymentsToAcquireProductiveAssets",
      "PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets",
      "PaymentsToExploreAndDevelopOilAndGasProperties",
      "PaymentsToAcquireOilAndGasProperty",
      "PaymentsForCapitalImprovements",
      "PaymentsToAcquireMachineryAndEquipment",
      "PaymentsToAcquireOtherPropertyPlantAndEquipment",
      "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities",
      "PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets",
    ],
    sign: -1,
  },
  { key: "sbc", concepts: ["ShareBasedCompensation", "ShareBasedPaymentsExpense"] },
  {
    key: "dividendsPaid",
    concepts: [
      "PaymentsOfDividendsCommonStock",
      "PaymentsOfDividends",
      "DividendsPaidClassifiedAsFinancingActivities",
    ],
    sign: -1,
  },
  {
    key: "buybacks",
    concepts: [
      "PaymentsForRepurchaseOfCommonStock",
      "PaymentsToAcquireOrRedeemEntitysShares",
    ],
    sign: -1,
  },
  // Diluted first, basic only where a period has no diluted figure at all —
  // the two differ by a percent or two, which is noise next to a missing year.
  // SHEL tags only the continuing-operations variants.
  {
    key: "eps",
    concepts: [
      "EarningsPerShareDiluted",
      "DilutedEarningsLossPerShare",
      "DilutedEarningsLossPerShareFromContinuingOperations",
      "EarningsPerShareBasic",
      "BasicEarningsLossPerShare",
      "BasicEarningsLossPerShareFromContinuingOperations",
    ],
    unit: "perShare",
  },
];

const PER_SHARE_CONCEPTS = FLOW.filter((c) => c.unit === "perShare").flatMap(
  (c) => c.concepts,
);

// Depreciation & amortisation, the one input EBITDA needs that isn't already a
// metric of its own. Kept out of FLOW because we don't store D&A — it exists
// only to turn operating income into EBITDA below. Concepts in preference
// order: filers use whichever of these their cash-flow statement is built on.
const DNA_CONCEPTS = [
  "DepreciationDepletionAndAmortization",
  "DepreciationAmortizationAndAccretionNet",
  "DepreciationAndAmortization",
  "DepreciationAmortisationAndImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss",
  "DepreciationAndAmortisationExpense",
];

// EBIT the long way round, for the filers that present no operating-income
// subtotal at all — oil and gas, pharma and the banks among them, which is why
// Chevron and Lilly had 70+ quarters of cash flow and 5 of EBITDA. Net income
// plus tax plus interest is the same figure approached from the bottom of the
// statement. All three are required: without the interest line this is not EBIT
// and quietly pretending otherwise would understate the multiple.
const TAX_CONCEPTS = [
  "IncomeTaxExpenseBenefit",
  "IncomeTaxExpenseContinuingOperations",
];
const INTEREST_CONCEPTS = [
  "InterestExpense",
  "InterestExpenseNonoperating",
  "InterestAndDebtExpense",
  "FinanceCosts",
];

// Instant balance-sheet snapshots (available every quarter, no derivation).
// Debt is intentionally omitted (no single unambiguous XBRL concept; mixing a
// derived debt with Yahoo's would risk a visible discontinuity).
const INSTANT: MetricCfg[] = [
  {
    key: "cash",
    concepts: [
      "CashAndCashEquivalentsAtCarryingValue",
      "CashAndCashEquivalents",
      "CashAndBankBalancesAtCentralBanks",
    ],
  },
  {
    key: "shares",
    concepts: [
      "CommonStockSharesOutstanding",
      "EntityCommonStockSharesOutstanding",
      "NumberOfSharesOutstanding",
    ],
    unit: "shares",
  },
];

function emptyMetrics(): StatementMetrics {
  return {
    revenue: null,
    ebitda: null,
    netIncome: null,
    eps: null,
    operatingIncome: null,
    grossProfit: null,
    rnd: null,
    sga: null,
    shares: null,
    totalDebt: null,
    cash: null,
    fcf: null,
    ocf: null,
    capex: null,
    sbc: null,
    dividendsPaid: null,
    buybacks: null,
  };
}

// Pure: parsed companyfacts JSON → statement rows (quarterly + annual) in the
// shared StatementMetrics shape. No network — unit-tested against a fixture.
//
/**
 * Settles which of the filed revenue figures is the company's total.
 *
 * The concepts also get used for a slice of it (P&G tagged one business as
 * "Revenues", 28bn of 82bn; Spotify files advertising as revenue from
 * contracts), so a total-type figure half as big again wins. And contracts can
 * only exceed "Revenues" when they are gross: Mastercard's are before the
 * rebates it pays banks, 21.8bn against 15.0. Far below half, "Revenues" is a
 * slice again: Nio tags 0.1bn of its 49 that way. Smaller gaps are definitions
 * (other income, excise) and stay as they are.
 */
function wholeRevenue(
  into: Map<string, StatementMetrics>,
  read: (concept: string) => Map<string, number>,
  /** The least share of contracts that still counts as net of rebates. */
  leastNet: number,
  /** Set for quarters: a total that is the whole year's is a mistagged one. */
  years?: Map<string, StatementMetrics>,
) {
  const revenues = read("Revenues");
  const totals = [revenues, read("SalesRevenueNet"), read("Revenue")];
  const contracts = read("RevenueFromContractWithCustomerExcludingAssessedTax");
  for (const [end, m] of into) {
    if (m.revenue == null) continue;
    const net = revenues.get(end);
    const gross = m.revenue === contracts.get(end) && net != null && net > 0;
    if (gross && m.revenue > 1.15 * net && net > leastNet * m.revenue) {
      m.revenue = net;
    }
    const year = years?.get(end)?.revenue;
    const most = Math.max(
      ...totals.map((s) => s.get(end) ?? 0).filter((v) => v !== year),
      0,
    );
    if (most > 1.5 * m.revenue) m.revenue = most;
  }
}

/**
 * Repairs fourth-quarter EPS where the share count moved during the year.
 *
 * Nobody files a fourth quarter, so it is derived as year minus three quarters.
 * That holds for money, but EPS only adds up while the share count stands
 * still. In an IPO year it does not: Uber's last quarter of 2019 came out as a
 * profit of 0.85 a share on a loss of 1.1bn (reported: -0.64). Average share
 * counts DO add up (the year's is the mean of its quarters'), so the fourth
 * comes from those. If that gives no sensible count either, no figure is
 * better than one with the wrong sign.
 */
export function fixFourthQuarterEps(
  quarters: Map<string, StatementMetrics>,
  years: Map<string, StatementMetrics>,
  /** Quarter ends whose EPS a filing states outright. Those are right as is. */
  filed: Set<string>,
) {
  const shares = (m: StatementMetrics) =>
    m.netIncome && m.eps ? m.netIncome / m.eps : null;
  for (const [end, year] of years) {
    const q4 = quarters.get(end);
    if (!q4?.eps || !q4.netIncome || filed.has(end)) continue;
    const from = new Date(Date.parse(end) - 330 * DAY).toISOString().slice(0, 10);
    const first = [...quarters]
      .filter(([e]) => e > from && e < end)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, m]) => m)
      .filter((m) => m.eps != null || m.netIncome != null);
    if (first.length !== 3 || year.eps == null) continue;
    const wrongSign = Math.sign(q4.eps) !== Math.sign(q4.netIncome);
    const counts = [...first, year].map(shares);
    // The third quarter's count is the yardstick. While the plain subtraction
    // implies anything near it, leave it: preferred dividends and minority
    // interests make net income over EPS a rough count at a bank or Boeing.
    // (Block's third quarter of 2021 rounded to 0.00: then the year's count.)
    const before =
      (Math.abs(first[2].eps ?? 0) >= 0.05 ? counts[2] : counts[3]) ?? Infinity;
    const implied = q4.netIncome / q4.eps / before;
    if (!wrongSign && implied > 0.5 && implied < 2) continue;
    // EPS is filed to the cent, so a count read off 0.01 means little.
    const precise = [...first, year].every((m) => Math.abs(m.eps ?? 0) >= 0.1);
    const known = counts.every((n): n is number => n != null && n > 0);
    const [a, b, c, avg] = counts as number[];
    const last = known ? 4 * avg - a - b - c : 0;
    if (known && (precise || wrongSign) && last > 0.67 * c && last < 8 * c) {
      q4.eps = q4.netIncome / last;
    } else if (wrongSign || Math.abs(q4.eps) >= 0.1) {
      q4.eps = null;
    }
  }
}

// `splits` puts every per-share figure on today's share count. See
// restatePerShare.
export function extractStatements(
  filed: Facts,
  splits: Split[] = [],
  /** Reproduce an earlier version of this reader; see corrections. */
  earlier: { currency?: string; asBefore?: boolean; anyNet?: boolean; lastYear?: boolean } = {},
): EdgarRow[] {
  const facts = restatePerShare(filed, splits);
  const ccy = earlier.currency ?? reportingCurrency(facts);
  const asFiled = !(earlier.lastYear || earlier.asBefore || earlier.anyNet);
  const qMetrics = new Map<string, StatementMetrics>();
  const aMetrics = new Map<string, StatementMetrics>();
  const ensure = (m: Map<string, StatementMetrics>, end: string) => {
    let cur = m.get(end);
    if (!cur) {
      cur = emptyMetrics();
      m.set(end, cur);
    }
    return cur;
  };

  for (const cfg of FLOW) {
    const unit = unitFor(cfg.unit ?? "money", ccy);
    const sign = cfg.sign ?? 1;
    // Buybacks come in lumps, so "like the other quarters" says nothing there.
    const matched = asFiled && cfg.key !== "buybacks";
    for (const [end, v] of flowSeries(facts, cfg.concepts, unit, sign, matched)) {
      ensure(qMetrics, end)[cfg.key] = v;
    }
    for (const [end, v] of annualFlow(facts, cfg.concepts, unit, sign)) {
      ensure(aMetrics, end)[cfg.key] = v;
    }
  }

  if (!earlier.asBefore) {
    const leastNet = earlier.anyNet ? 0 : 0.5;
    wholeRevenue(
      qMetrics,
      (c) => flowSeries(facts, [c], ccy, 1, asFiled),
      leastNet,
      asFiled ? aMetrics : undefined,
    );
    wholeRevenue(aMetrics, (c) => annualFlow(facts, [c], ccy, 1), leastNet);
    const eps = FLOW.find((c) => c.key === "eps")!.concepts;
    const perShare = unitFor("perShare", ccy);
    const filedEps = new Set(pickFramed(facts, eps, perShare, Q_FRAME).keys());
    for (const d of durationFacts(facts, eps, perShare)) {
      if (periodMonths(d.start!, d.end) === 3) filedEps.add(d.end);
    }
    fixFourthQuarterEps(qMetrics, aMetrics, filedEps);
  }

  for (const cfg of INSTANT) {
    const unit = unitFor(cfg.unit ?? "money", ccy);
    const sign = cfg.sign ?? 1;
    const inst = instantSeries(facts, cfg.concepts, unit, sign);
    for (const [end, v] of inst) ensure(qMetrics, end)[cfg.key] = v;
    // Annual balance = the instant at each fiscal year-end (matches a QI frame).
    for (const end of aMetrics.keys()) {
      const v = inst.get(end);
      if (v != null) ensure(aMetrics, end)[cfg.key] = v;
    }
  }

  // EBITDA = operating income + D&A. Yahoo only ever reports it for the ~5
  // quarters in its free window, so without this every company's EBITDA chart
  // is five bars deep no matter how much history the rest of the page has.
  const dnaQ = flowSeries(facts, DNA_CONCEPTS, ccy, 1, asFiled);
  const dnaA = annualFlow(facts, DNA_CONCEPTS, ccy, 1);
  const taxQ = flowSeries(facts, TAX_CONCEPTS, ccy, 1, asFiled);
  const taxA = annualFlow(facts, TAX_CONCEPTS, ccy, 1);
  const intQ = flowSeries(facts, INTEREST_CONCEPTS, ccy, 1, asFiled);
  const intA = annualFlow(facts, INTEREST_CONCEPTS, ccy, 1);
  for (const [m, dna, tax, int] of [
    [qMetrics, dnaQ, taxQ, intQ],
    [aMetrics, dnaA, taxA, intA],
  ] as const) {
    for (const [end, met] of m.entries()) {
      if (met.ocf != null && met.capex != null) met.fcf = met.ocf + met.capex;
      const d = dna.get(end);
      if (d == null) continue;
      // Operating income when the filer tags it — one line, no assumptions.
      // Otherwise build EBIT from the bottom up. A company either tags the
      // subtotal or it doesn't, consistently, so this never mixes the two
      // definitions inside one company's history.
      if (met.operatingIncome != null) {
        met.ebitda = met.operatingIncome + d;
        continue;
      }
      const taxV = tax.get(end);
      const intV = int.get(end);
      if (met.netIncome != null && taxV != null && intV != null) {
        met.ebitda = met.netIncome + taxV + intV + d;
      }
    }
  }

  const rows = (m: Map<string, StatementMetrics>, type: "q" | "a"): EdgarRow[] =>
    [...m.entries()]
      .map(([periodEnd, metrics]) => ({ periodEnd, periodType: type, metrics }))
      .sort((x, y) => x.periodEnd.localeCompare(y.periodEnd));

  return [...rows(qMetrics, "q"), ...rows(aMetrics, "a")];
}

/* ─────────────── reconciling EDGAR's shares with Yahoo's ─────────────── */

// ADR ratios are small whole numbers or their reciprocals. A measured ratio
// near one of these is that ratio; the rest of the distance is restatement and
// basic-vs-diluted noise, which snapping removes rather than baking in.
const ADR_RATIOS = [
  1 / 12, 1 / 10, 1 / 8, 1 / 6, 1 / 5, 1 / 4, 1 / 3, 1 / 2,
  1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20,
];

const MATCH_MS = 20 * 24 * 3600 * 1000;

/**
 * How many ordinary shares one quoted share stands for, measured against the
 * rows already on file.
 *
 * EDGAR reports per ORDINARY share; Yahoo reports per quoted share, and for an
 * ADR those are not the same thing — Shell's ADS is two ordinary shares, TSM's
 * is five. Merging the two sources unscaled puts a 5× cliff in the middle of
 * the P/E history at the exact week the deep history takes over.
 *
 * Measured rather than looked up: no free feed publishes ADR ratios, but every
 * ticker with a Yahoo row and an EDGAR row for the same period states it
 * directly. Returns null when there is nothing to measure against or the
 * samples disagree — an unscaled series is a smaller lie than a wrongly
 * scaled one.
 */
export function epsShareRatio(
  edgarRows: EdgarRow[],
  existing: Array<{ periodEnd: string; periodType: string; eps: number | null }>,
): number | null {
  const samples: number[] = [];
  for (const row of edgarRows) {
    const e = row.metrics.eps;
    // Near-zero EPS makes the ratio explode; a loss year can differ in sign
    // between a continuing-operations figure and a total one.
    if (e == null || Math.abs(e) < 0.05) continue;
    const t = Date.parse(row.periodEnd);
    for (const other of existing) {
      if (other.periodType !== row.periodType || other.eps == null) continue;
      if (Math.abs(Date.parse(other.periodEnd) - t) > MATCH_MS) continue;
      const r = other.eps / e;
      if (r > 0) samples.push(r);
      break;
    }
  }
  if (samples.length === 0) return null;
  samples.sort((a, b) => a - b);
  const mid = samples[Math.floor(samples.length / 2)];
  // One period disagreeing with the others means we are not measuring a share
  // ratio at all — a changed accounting basis, say — so measure nothing.
  if (samples.some((s) => Math.abs(s - mid) > 0.1 * mid)) return null;
  const snapped = ADR_RATIOS.find((r) => Math.abs(mid - r) <= 0.05 * r);
  return snapped ?? mid;
}

/**
 * The rows recent enough to have come from Yahoo itself, which serves about
 * four years. Older ones were written from EDGAR, so measuring EDGAR against
 * them proves nothing: Alibaba's ratio of eight went unnoticed because ten
 * years of its own unscaled figures outvoted the four that showed it.
 */
export function recentRows<T extends { periodEnd: string }>(rows: T[], now: number): T[] {
  return rows.filter((r) => now - Date.parse(r.periodEnd) < 4.5 * 365 * DAY);
}

/**
 * Whether a stored EPS is on an outdated share count and the restated filing
 * should replace it. Only for companies that have split or trade as an ADR
 * bundle, only when the two are far apart (a third, or opposite signs), and
 * never for the latest quarters, where Yahoo's own figure is current.
 */
export function isStaleEps(o: {
  periodEnd: string;
  periodType: string;
  stored: number | null;
  filed: number | null;
  hasSplits: boolean;
  adrRatio: number;
  /** The ordinary share's own splits are on file (HOME_SPLITS). */
  homeSplitsKnown?: boolean;
  now: number;
}): boolean {
  if (o.stored == null || o.filed == null) return false;
  if (!o.hasSplits && o.adrRatio === 1) return false;
  const age = (o.now - Date.parse(o.periodEnd)) / DAY;
  if (o.periodType === "q" && age < 490) return false;
  // Ordinary shares can split without the ADR doing so, and no feed says when.
  // Without that date, older filings can't be told apart, so leave them alone.
  if (o.adrRatio !== 1 && !o.homeSplitsKnown && age > 6 * 365) return false;
  if (Math.abs(o.stored - o.filed) < 0.02) return false;
  const q = o.stored / o.filed;
  return !(q > 0.75 && q < 1.33);
}

/**
 * Stored figures this reader once got wrong, with what it reads today.
 *
 * Enrichment only fills gaps, so a mistake written once would stay for good:
 * Alibaba's years up to 2021 came from the filing's dollar column and sat next
 * to later ones in yuan. `earlier` holds the same filing as past versions read
 * it (in dollars, or before wholeRevenue and fixFourthQuarterEps). A stored
 * figure is replaced only when it IS one of those readings, within 1%, so
 * nothing Yahoo wrote is touched. The one exception is a per-share figure whose
 * sign contradicts net income where the filing's does not.
 */
export function corrections(
  stored: StatementMetrics,
  filed: StatementMetrics,
  earlier: (StatementMetrics | undefined)[],
): Partial<StatementMetrics> {
  const out: Partial<StatementMetrics> = {};
  const near = (a: number, b: number, by: number) => Math.abs(a / b - 1) < by;
  for (const k of Object.keys(filed) as (keyof StatementMetrics)[]) {
    const [was, now] = [stored[k], filed[k]];
    // Only an EPS is ever withdrawn; other gaps are concepts we don't map.
    if (!was || (now == null && k !== "eps") || (now && near(was, now, 0.05))) continue;
    if (earlier.some((e) => e?.[k] && near(was, e[k]!, 0.01))) out[k] = now;
  }
  const income = filed.netIncome;
  if (stored.eps && income && Math.abs(stored.eps) >= 0.02) {
    const agrees = (eps: number) => Math.sign(eps) === Math.sign(income);
    const known = filed.eps ? agrees(filed.eps) : earlier.some((e) => e?.eps);
    if (!agrees(stored.eps) && known) out.eps = filed.eps;
  }
  return out;
}

/** EDGAR rows restated per quoted share. Returns the input when ratio is 1. */
export function scaleEps(rows: EdgarRow[], ratio: number): EdgarRow[] {
  if (ratio === 1) return rows;
  return rows.map((r) =>
    r.metrics.eps == null
      ? r
      : { ...r, metrics: { ...r.metrics, eps: r.metrics.eps * ratio } },
  );
}

// SEC asks for a descriptive User-Agent with contact info; requests without one
// are 403'd. Ticker→CIK map is fetched once and cached for the warm function.
const SEC_UA = "TrimmTrack research bot (+https://www.trimmtrack.com)";
let cikMap: Record<string, string> | null = null;

// A few tickers resolve in company_tickers.json to a holding/shell entity that
// carries no XBRL statements, shadowing the real operating filer; pin those to
// the operating company's CIK so the backfill finds their data.
const CIK_OVERRIDES: Record<string, string> = {
  XOM: "0000034088", // Exxon Mobil Corporation (map points to a holdings shell)
};

async function resolveCik(ticker: string): Promise<string | null> {
  // Market-suffixed symbols (SAN.MC, MC.PA…) are listed only on their home
  // exchange and file nothing with the SEC. An ADR of the same company (SAN,
  // MC…) usually does — but that is a different symbol with a different price
  // series, so resolving one to the other here is not ours to do.
  if (ticker.includes(".")) return null;
  const override = CIK_OVERRIDES[ticker.toUpperCase()];
  if (override) return override;
  if (!cikMap) {
    const r = await fetch("https://www.sec.gov/files/company_tickers.json", {
      headers: { "User-Agent": SEC_UA },
    });
    if (!r.ok) return null;
    const data = (await r.json()) as Record<
      string,
      { cik_str: number; ticker: string }
    >;
    const map: Record<string, string> = {};
    for (const k in data) {
      const row = data[k];
      if (row?.ticker) {
        map[row.ticker.toUpperCase()] = String(row.cik_str).padStart(10, "0");
      }
    }
    cikMap = map;
  }
  return cikMap[ticker.toUpperCase()] ?? null;
}

// Network entry point: ticker → deep-history rows and the currency they are
// stated in, or null when the ticker files nothing with the SEC / EDGAR is
// unavailable. Never throws.
//
// The currency is part of the answer, not a detail: these rows are merged into
// the same table as Yahoo's, and a 20-F filer reporting in EUR beside Yahoo
// figures in USD would put a silent 15% step in the middle of every chart. The
// caller compares the two before writing anything.
export async function fetchEdgarStatements(
  ticker: string,
  splits: Split[] = [],
): Promise<{ currency: string; rows: EdgarRow[]; earlier: EdgarRow[][] } | null> {
  try {
    const cik = await resolveCik(ticker.trim().toUpperCase());
    if (!cik) return null;
    const r = await fetch(
      `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`,
      { headers: { "User-Agent": SEC_UA } },
    );
    if (!r.ok) return null;
    const facts = await r.json();
    const rows = extractStatements(facts, splits);
    if (!rows.length) return null;
    const currency = reportingCurrency(facts);
    const earlier = [
      extractStatements(facts, splits, { asBefore: true }),
      extractStatements(facts, splits, { anyNet: true }),
      extractStatements(facts, splits, { lastYear: true }),
    ];
    if (currency !== "USD") {
      earlier.push(extractStatements(facts, splits, { currency: "USD", asBefore: true }));
    }
    return { currency, rows, earlier };
  } catch {
    return null;
  }
}
