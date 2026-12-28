// What each sale in the user's trades returned, what those shares had cost and
// the difference. The one place that decides it, so the Spanish assistant and
// the annual report cannot show two figures for the same sale.

import { dedupeTransactions, normalizeTicker, type Transaction } from "../excel-parser";
import { currencyOf } from "../txn-currency";

/**
 * Where the cost of a sale comes from:
 *   row      — the purchase written in the same row as the sale
 *   fifo     — the oldest purchases still unsold, first in, first out
 *   recorded — the purchases aren't there, but the data gives the result
 *   unknown  — neither: the sale has no gain we could defend
 */
export type CostBasis = "row" | "fifo" | "recorded" | "unknown";

export type Disposal = {
  ticker: string;
  currency: string;
  sellDate: string | null;
  /** The file only gave the year; the day in `sellDate` is a placeholder. */
  yearOnly: boolean;
  shares: number;
  /** Null when the data has the result and nothing else. */
  proceeds: number | null;
  cost: number | null;
  gain: number | null;
  basis: CostBasis;
  /** First and last purchase the shares came from. Null = no date known. */
  boughtFrom: string | null;
  boughtTo: string | null;
  sellFees: number | null;
  /** The result written in the data, when it isn't the one worked out here. */
  recordedGain: number | null;
};

const EPS = 1e-6;

/** Cost per share, fees included when the row's total says so. */
function unitCost(t: Transaction): number | null {
  const total = t.buyValue != null && t.shares > 0 ? t.buyValue : null;
  if (t.buyPrice == null) return total == null ? null : total / t.shares;
  const gross = t.buyPrice * t.shares;
  // A total far from shares × price is something else (what is left, a typo).
  const isTotalPaid =
    total != null && total >= gross * 0.99 && total <= gross + Math.max(15, gross * 0.03);
  return isTotalPaid ? total / t.shares : t.buyPrice;
}

/** Sheets that list sales by year get 1 July as their day (excel-parser.ts). */
function isYearOnly(t: Transaction): boolean {
  return !t.buyDate && t.shares === t.sellShares && !!t.sellDate?.endsWith("-07-01");
}

/** Purchase and sale side by side, but sold before it was bought: unrelated. */
function pairs(t: Transaction): boolean {
  return t.shares > 0 && !(t.buyDate && t.sellDate && t.buyDate > t.sellDate);
}

type Lot = { shares: number; unit: number | null; date: string | null };

/** Every sale, in the order the rows came. */
export function disposalsFrom(txns: Transaction[]): Disposal[] {
  const rows = dedupeTransactions(txns);
  const out = new Map<number, Disposal>();
  const loose = new Map<string, { lots: Lot[]; sales: number[] }>();

  rows.forEach((t, i) => {
    const sold = t.sellShares ?? 0;
    const paired = sold > 0 && pairs(t);
    const key = `${normalizeTicker(t.ticker)}|${currencyOf(t)}`;
    const group = loose.get(key) ?? { lots: [], sales: [] };
    loose.set(key, group);

    const left = paired ? t.shares - sold : t.shares;
    if (left > EPS) group.lots.push({ shares: left, unit: unitCost(t), date: t.buyDate });
    if (sold <= 0) return;

    const proceeds = t.sellValue ?? (t.sellPrice != null ? sold * t.sellPrice : null);
    const unit = paired ? unitCost(t) : null;
    out.set(i, {
      ticker: normalizeTicker(t.ticker),
      currency: currencyOf(t),
      sellDate: t.sellDate,
      yearOnly: isYearOnly(t),
      shares: sold,
      proceeds,
      cost: unit == null ? null : unit * sold,
      gain: null,
      basis: unit != null && proceeds != null ? "row" : "unknown",
      boughtFrom: paired ? t.buyDate : null,
      boughtTo: paired ? t.buyDate : null,
      sellFees: t.sellFees ?? null,
      recordedGain: t.result,
    });
    if (!paired) group.sales.push(i);
  });

  for (const { lots, sales } of loose.values()) {
    // Without a date there is no first in: only a lone purchase needs none.
    const ordered = lots.length === 1 || lots.every((l) => l.date);
    const queue = [...lots].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
    const byDate = [...sales].sort((a, b) =>
      (rows[a].sellDate ?? "9999").localeCompare(rows[b].sellDate ?? "9999"),
    );
    for (const i of byDate) {
      const d = out.get(i)!;
      let need = d.shares;
      let cost: number | null = 0;
      const dates: (string | null)[] = [];
      while (need > EPS && queue.length > 0) {
        const lot = queue[0];
        if (lot.date && d.sellDate && lot.date > d.sellDate) break; // bought later
        const used = Math.min(need, lot.shares);
        cost = cost == null || lot.unit == null ? null : cost + used * lot.unit;
        dates.push(lot.date);
        need -= used;
        lot.shares -= used;
        if (lot.shares <= EPS) queue.shift();
      }
      if (need > EPS || cost == null || !ordered || d.proceeds == null || !d.sellDate) continue;
      d.cost = cost;
      d.basis = "fifo";
      d.boughtFrom = dates[0];
      d.boughtTo = dates[dates.length - 1];
    }
  }

  return [...out.keys()]
    .sort((a, b) => a - b)
    .map((i) => {
      const d = out.get(i)!;
      if (d.basis !== "unknown") {
        const gain = d.proceeds! - d.cost!;
        const off = d.recordedGain != null && Math.abs(gain - d.recordedGain) > Math.max(1, d.proceeds! * 0.005);
        return { ...d, gain, recordedGain: off ? d.recordedGain : null };
      }
      if (d.recordedGain == null) return { ...d, cost: null };
      return {
        ...d,
        basis: "recorded" as const,
        gain: d.recordedGain,
        cost: d.proceeds == null ? null : d.proceeds - d.recordedGain,
        recordedGain: null,
      };
    });
}
