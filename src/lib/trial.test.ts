import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Transaction } from "./excel-parser";

function fakeStorage(full = false) {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error("QuotaExceededError");
      m.set(k, v);
    },
    removeItem: (k: string) => void m.delete(k),
  };
}

const buy = (ticker: string, cost: number, extra: Partial<Transaction> = {}): Transaction => ({
  ticker,
  shares: 1,
  buyPrice: cost,
  buyValue: cost,
  buyDate: "2024-01-15",
  sellShares: null,
  sellPrice: null,
  sellValue: null,
  sellDate: null,
  result: null,
  portfolio: "manual",
  ...extra,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => buy(`T${i}`, 100 + i));

async function load() {
  vi.resetModules();
  return import("./trial");
}

beforeEach(() => {
  vi.stubGlobal("localStorage", fakeStorage());
  vi.stubGlobal("sessionStorage", fakeStorage());
  vi.stubGlobal("window", new EventTarget());
});

describe("portfolio without an account", () => {
  it("is still there on the next visit", async () => {
    (await load()).addTrialHolding(buy("KO", 60));
    const later = await load();
    expect(later.getTrialTxns().map((t) => t.ticker)).toEqual(["KO"]);
  });

  it("takes 15 positions, and more shares of one already held", async () => {
    const t = await load();
    for (const x of many(15)) expect(t.addTrialHolding(x)).toBe(true);
    expect(t.addTrialHolding(buy("NEW", 10))).toBe(false);
    expect(t.addTrialHolding(buy("t3", 50))).toBe(true);
    expect(t.trialPositionCount()).toBe(15);
  });

  it("keeps the 15 largest of a file, with all their rows, and names the rest", async () => {
    const t = await load();
    t.setTrialFromFile({
      transactions: [...many(17), buy("T16", 5, { buyDate: "2024-03-01" })],
      dividends: [
        { ticker: "T0", amount: 1, date: null },
        { ticker: "T16", amount: 2, date: null },
      ],
    });
    const p = t.getTrial();
    expect(p.dropped.sort()).toEqual(["T0", "T1"]);
    expect(p.transactions.filter((x) => x.ticker === "T16")).toHaveLength(2);
    expect(p.dividends.map((d) => d.ticker)).toEqual(["T16"]);
  });

  it("doesn't count what has been sold", async () => {
    const t = await load();
    const sold = buy("OLD", 900, { sellShares: 1, sellPrice: 950, sellValue: 950, sellDate: "2024-06-01", result: 50 });
    t.setTrialFromFile({ transactions: [...many(15), sold] });
    expect(t.getTrial().dropped).toEqual([]);
    expect(t.getTrialTxns()).toHaveLength(16);
    expect(t.trialPositionCount()).toBe(15);
  });

  it("undoes a removal, a clearing and a replacement", async () => {
    const t = await load();
    const tickers = () => t.getTrialTxns().map((x) => x.ticker);
    t.addTrialHolding(buy("KO", 60));
    t.addTrialHolding(buy("PEP", 60));
    t.removeTrialHolding("KO");
    expect(tickers()).toEqual(["PEP"]);
    t.undoTrial();
    expect(tickers()).toEqual(["KO", "PEP"]);
    t.clearTrial();
    expect(t.hasTrial()).toBe(false);
    t.undoTrial();
    expect(tickers()).toEqual(["KO", "PEP"]);
    t.setTrialFromFile({ transactions: [buy("MU", 1)] });
    t.undoTrial();
    expect(tickers()).toEqual(["KO", "PEP"]);
    t.clearTrial({ forget: true });
    expect(t.canUndoTrial()).toBe(false);
  });

  it("reads the portfolio of a tab opened before the change", async () => {
    sessionStorage.setItem("trimm_trial_v1", JSON.stringify([buy("KO", 60)]));
    const t = await load();
    expect(t.trialPositionCount()).toBe(1);
    t.clearTrial();
    expect(t.hasTrial()).toBe(false);
  });

  it("works for the visit when the browser won't store it, and says so", async () => {
    vi.stubGlobal("localStorage", fakeStorage(true));
    const t = await load();
    t.addTrialHolding(buy("KO", 60));
    expect(t.trialPositionCount()).toBe(1);
    expect(t.trialIsStored()).toBe(false);
  });
});
