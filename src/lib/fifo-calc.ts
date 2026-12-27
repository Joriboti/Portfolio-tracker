// FIFO lot matching for the public calculator: pure, so the worked examples on
// the landing pages can be tested against the code that produces them.

export interface FifoOp {
  type: "buy" | "sell";
  shares: string;
  price: string;
  /** Optional commission. Raises the cost of a buy, lowers a sale's proceeds. */
  fee?: string;
}

export interface FifoRow {
  /** Realized result of a sell (null for buys and incomplete rows). */
  result: number | null;
  oversold: boolean;
}

/** One purchase, and how much of it the sales have used up. */
export interface FifoLot {
  bought: number;
  left: number;
  /** Cost per share, commission included. */
  price: number;
}

export interface FifoResult {
  rows: FifoRow[];
  /** Every purchase, oldest first, including the ones fully sold. */
  lots: FifoLot[];
  remainingShares: number;
  remainingCost: number;
  totalRealized: number;
}

/** Match each sell, top to bottom, against the oldest lots still open. */
export function matchFifo(ops: FifoOp[]): FifoResult {
  const lots: { shares: number; price: number }[] = [];
  const purchases: FifoLot[] = [];
  const rows: FifoRow[] = [];
  let totalRealized = 0;

  for (const op of ops) {
    const shares = Number(op.shares);
    const price = Number(op.price);
    const fee = Number(op.fee || 0);
    const valid =
      op.shares !== "" &&
      op.price !== "" &&
      Number.isFinite(shares) &&
      Number.isFinite(price) &&
      Number.isFinite(fee) &&
      shares > 0;

    if (!valid) {
      rows.push({ result: null, oversold: false });
      continue;
    }

    if (op.type === "buy") {
      const lot = { shares, price: price + fee / shares };
      lots.push(lot);
      purchases.push({ bought: shares, left: shares, price: lot.price });
      rows.push({ result: null, oversold: false });
      continue;
    }

    let toSell = shares;
    let result = -fee;
    while (toSell > 0 && lots.length > 0) {
      const lot = lots[0];
      const take = Math.min(toSell, lot.shares);
      result += take * (price - lot.price);
      lot.shares -= take;
      purchases[purchases.length - lots.length].left = lot.shares <= 1e-9 ? 0 : lot.shares;
      toSell -= take;
      if (lot.shares <= 1e-9) lots.shift();
    }
    totalRealized += result;
    rows.push({ result, oversold: toSell > 1e-9 });
  }

  const remainingShares = lots.reduce((s, l) => s + l.shares, 0);
  const remainingValue = lots.reduce((s, l) => s + l.shares * l.price, 0);
  return {
    rows,
    lots: purchases,
    remainingShares,
    remainingCost: remainingShares > 0 ? remainingValue / remainingShares : 0,
    totalRealized,
  };
}
