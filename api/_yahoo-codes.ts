// Revenue and diluted EPS from Yahoo's coded series. NOT a route.
//
// In December 2026 Yahoo's statements feed stopped answering TotalRevenue and
// DilutedEPS by name: the request succeeds and those two lines are simply not
// in it, for every company. The same figures are still served under the feed's
// internal codes, which yahoo-finance2 has no way to ask for. Checked against
// 80 companies on 2026-12-25: four quarters of each add up to the trailing
// revenue and EPS Yahoo shows elsewhere, ADRs included (per quoted share, in
// the filing currency, exactly like the names they replace).

export type CodedMetrics = { revenue: number | null; eps: number | null };

const REVENUE = "EQ2CG";
const DILUTED_EPS = "EQ4P8";
const SUFFIX = { quarterly: "3M", annual: "12M" } as const;

type Point = {
  asOfDate?: unknown;
  restatedValue?: { raw?: unknown };
  reportedValue?: { raw?: unknown };
} | null;

/** Pure: the feed's JSON → period end → the two figures. */
export function parseCodedSeries(json: unknown): Map<string, CodedMetrics> {
  const out = new Map<string, CodedMetrics>();
  const result = (json as { timeseries?: { result?: unknown } } | null)?.timeseries?.result;
  if (!Array.isArray(result)) return out;
  for (const series of result as Array<Record<string, unknown>>) {
    const type = (series?.meta as { type?: string[] } | undefined)?.type?.[0];
    if (!type) continue;
    const key = type.startsWith(`${REVENUE}_`)
      ? "revenue"
      : type.startsWith(`${DILUTED_EPS}_`)
        ? "eps"
        : null;
    const points = series[type];
    if (!key || !Array.isArray(points)) continue;
    for (const p of points as Point[]) {
      const value = p?.reportedValue?.raw ?? p?.restatedValue?.raw;
      if (typeof p?.asOfDate !== "string" || typeof value !== "number") continue;
      if (!Number.isFinite(value)) continue;
      const row = out.get(p.asOfDate) ?? { revenue: null, eps: null };
      row[key] = value;
      out.set(p.asOfDate, row);
    }
  }
  return out;
}

/** Best-effort: an empty map on any failure. */
export async function fetchCodedSeries(
  symbol: string,
  type: "quarterly" | "annual",
): Promise<Map<string, CodedMetrics>> {
  try {
    const params = new URLSearchParams({
      period1: String(Date.parse("2016-01-01") / 1000),
      period2: String(Math.floor(Date.now() / 1000)),
      type: [REVENUE, DILUTED_EPS].map((c) => `${c}_${SUFFIX[type]}`).join(","),
    });
    const r = await fetch(
      `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}?${params}`,
      { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) },
    );
    return r.ok ? parseCodedSeries(await r.json()) : new Map();
  } catch {
    return new Map();
  }
}
