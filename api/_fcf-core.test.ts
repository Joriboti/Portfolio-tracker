import { describe, expect, it, vi } from "vitest";
import { loadFreeCashflow, normaliseSubUnit, type YahooFcfClient } from "./_fcf-core";

const NOW = Date.parse("2026-12-25");
const ENDS = ["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];

const client = (over: Partial<YahooFcfClient> = {}): YahooFcfClient => ({
  fundamentalsTimeSeries: vi.fn(async () => []),
  chart: vi.fn(async () => ({ quotes: [] })),
  ...over,
});
const stored = (values: number[]) => async () =>
  values.map((fcf, i) => ({ period_end: ENDS[i], period_type: "q", fcf: String(fcf) }));
const base = {
  symbol: "X",
  industry: "Semiconductors",
  filingCurrency: "USD",
  quoteCurrency: "USD",
  now: NOW,
};

describe("loadFreeCashflow", () => {
  it("uses the statements on file without asking Yahoo", async () => {
    const yahoo = client();
    expect(await loadFreeCashflow({ ...base, sql: stored([1, 2, 3, 4]), yahoo })).toBe(10);
    expect(yahoo.fundamentalsTimeSeries).not.toHaveBeenCalled();
    expect(yahoo.chart).not.toHaveBeenCalled();
  });

  it("reads Yahoo's cash-flow statements when nothing is on file", async () => {
    const yahoo = client({
      fundamentalsTimeSeries: async (_s, o) =>
        o.type === "quarterly"
          ? ENDS.map((d) => ({
              date: new Date(d),
              operatingCashFlow: 5,
              capitalExpenditure: -2,
            }))
          : [],
    });
    const sql = async () => {
      throw new Error("relation does not exist");
    };
    expect(await loadFreeCashflow({ ...base, sql, yahoo })).toBe(12);
    expect(await loadFreeCashflow({ ...base, sql: null, yahoo })).toBe(12);
  });

  it("converts to the currency the share trades in", async () => {
    const adr = { ...base, filingCurrency: "TWD", sql: stored([100, 100, 100, 100]) };
    const chart = vi.fn(async () => ({ quotes: [{ close: 0.02 }, { close: 0.03 }, { close: null }] }));
    expect(await loadFreeCashflow({ ...adr, yahoo: client({ chart }) })).toBeCloseTo(12, 10);
    expect(chart).toHaveBeenCalledWith("TWDUSD=X", expect.anything(), expect.anything());
  });

  it("gives nothing rather than a figure in the wrong currency", async () => {
    const adr = { ...base, filingCurrency: "TWD", sql: stored([100, 100, 100, 100]) };
    expect(await loadFreeCashflow({ ...adr, yahoo: client() })).toBeNull();
  });

  it("gives nothing for a bank", async () => {
    const r = await loadFreeCashflow({
      ...base,
      industry: "Banks - Diversified",
      sql: stored([1, 2, 3, 4]),
      yahoo: client(),
    });
    expect(r).toBeNull();
  });
});

describe("normaliseSubUnit", () => {
  it("brings London pence to pounds", () => {
    expect(normaliseSubUnit(250, "GBp")).toEqual({ price: 2.5, currency: "GBP" });
    expect(normaliseSubUnit(250, "USD")).toEqual({ price: 250, currency: "USD" });
  });
});
