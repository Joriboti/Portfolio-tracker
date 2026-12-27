// The portfolio of a visitor without an account. It lives in this browser's
// localStorage, so it is still there on the next visit, and never touches the
// DB. Up to TRIAL_MAX_POSITIONS open positions; more than that needs an
// account. On sign-in it is carried over (see useTrialCarryOver).

import {
  aggregatePositions,
  normalizeTicker,
  type Dividend,
  type Interest,
  type Transaction,
  type WealthEntry,
} from "./excel-parser";

const KEY = "trimm_trial_v2";
// Until 2026-12 it was a bare list of transactions that died with the tab.
const SESSION_KEY_V1 = "trimm_trial_v1";

/** Fired on the window whenever the trial changes, so open views can refresh. */
export const TRIAL_EVENT = "trial-change";

/** Open positions (distinct tickers still held). Sold ones don't count. */
export const TRIAL_MAX_POSITIONS = 15;

export type TrialPortfolio = {
  transactions: Transaction[];
  dividends: Dividend[];
  interests: Interest[];
  wealth: WealthEntry[];
  /** Open positions of the imported file that didn't fit. */
  dropped: string[];
};

const EMPTY: TrialPortfolio = {
  transactions: [],
  dividends: [],
  interests: [],
  wealth: [],
  dropped: [],
};

// Used when the browser refuses to store (private mode, storage full): the
// portfolio still works until the page is closed.
let memory: string | null = null;
// What the last removal, clearing or replacement threw away.
let undo: TrialPortfolio | null = null;

function list<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

function parse(raw: string | null): TrialPortfolio | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v)) return { ...EMPTY, transactions: v as Transaction[] };
    if (!v || typeof v !== "object") return null;
    return {
      transactions: list(v.transactions),
      dividends: list(v.dividends),
      interests: list(v.interests),
      wealth: list(v.wealth),
      dropped: list(v.dropped),
    };
  } catch {
    return null;
  }
}

export function getTrial(): TrialPortfolio {
  if (memory != null) return parse(memory) ?? EMPTY;
  try {
    return (
      parse(localStorage.getItem(KEY)) ?? parse(sessionStorage.getItem(SESSION_KEY_V1)) ?? EMPTY
    );
  } catch {
    return EMPTY;
  }
}

function save(next: TrialPortfolio) {
  const raw = JSON.stringify(next);
  try {
    if (next.transactions.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, raw);
    sessionStorage.removeItem(SESSION_KEY_V1);
    memory = null;
  } catch {
    memory = raw;
  }
  window.dispatchEvent(new Event(TRIAL_EVENT));
}

export function getTrialTxns(): Transaction[] {
  return getTrial().transactions;
}

export function hasTrial(): boolean {
  return getTrialTxns().length > 0;
}

/** False when the browser wouldn't store it and it will go with the page. */
export function trialIsStored(): boolean {
  return memory == null;
}

function openTickers(txns: Transaction[]): string[] {
  return aggregatePositions(txns)
    .filter((p) => p.isOpen)
    .map((p) => p.ticker);
}

export function trialPositionCount(txns: Transaction[] = getTrialTxns()): number {
  return openTickers(txns).length;
}

/**
 * The file cut to what fits without an account: the largest positions by cost,
 * whole (every buy and sell of each), plus everything already sold.
 */
export function capTrial(data: Omit<TrialPortfolio, "dropped">): TrialPortfolio {
  // aggregatePositions sorts by cost, largest first.
  const dropped = openTickers(data.transactions).slice(TRIAL_MAX_POSITIONS);
  const out = new Set(dropped);
  const keep = (r: { ticker: string }) => !out.has(normalizeTicker(r.ticker));
  return {
    transactions: data.transactions.filter(keep),
    dividends: data.dividends.filter(keep),
    interests: data.interests,
    wealth: data.wealth,
    dropped,
  };
}

/** Replace the trial with an imported file. What was there can be undone. */
export function setTrialFromFile(
  data: Pick<TrialPortfolio, "transactions"> & Partial<TrialPortfolio>,
) {
  undo = hasTrial() ? getTrial() : null;
  save(capTrial({ ...EMPTY, ...data }));
}

/**
 * Append one manual holding. Returns false (and stores nothing) when it would
 * open a new position beyond the cap. Buying more of one already held is
 * always allowed.
 */
export function addTrialHolding(txn: Transaction): boolean {
  const cur = getTrial();
  const key = normalizeTicker(txn.ticker);
  const open = openTickers(cur.transactions);
  if (!open.includes(key) && open.length >= TRIAL_MAX_POSITIONS) return false;
  undo = null;
  save({
    ...cur,
    transactions: [...cur.transactions, txn],
    dropped: cur.dropped.filter((t) => t !== key),
  });
  return true;
}

/** Take one ticker out, with its dividends. */
export function removeTrialHolding(ticker: string) {
  const cur = getTrial();
  const key = normalizeTicker(ticker);
  const keep = (r: { ticker: string }) => normalizeTicker(r.ticker) !== key;
  undo = cur;
  save({
    ...cur,
    transactions: cur.transactions.filter(keep),
    dividends: cur.dividends.filter(keep),
  });
}

/** Delete it from this browser. `forget` also drops the way back. */
export function clearTrial({ forget = false } = {}) {
  undo = forget ? null : getTrial();
  save(EMPTY);
}

export function canUndoTrial(): boolean {
  return undo != null;
}

export function undoTrial() {
  if (!undo) return;
  const back = undo;
  undo = null;
  save(back);
}
