// Figures quoted in the English tool guides. They are the real output of the
// tools; tool-examples.test.ts recomputes them, so the copy cannot drift from
// the code without a failing test.

/** ETF simulator: 10,000 to start, 200 a month, 20 years, 0.2% fees. */
export const ETF_EXAMPLES = [
  { name: "Conservative", ret: 4, vol: 6, ter: 0.2, p10: 72_600, p50: 91_700, p90: 118_700 },
  { name: "Balanced", ret: 6.5, vol: 11, ter: 0.2, p10: 78_900, p50: 122_700, p90: 202_500 },
  { name: "Aggressive", ret: 8.5, vol: 16, ter: 0.2, p10: 78_100, p50: 150_400, p90: 319_700 },
] as const;
/** The balanced case again, with a 1.5% fee. */
export const ETF_HIGH_FEE = { ret: 6.5, vol: 11, ter: 1.5, p10: 66_800, p50: 102_700, p90: 167_900 } as const;
export const ETF_INVESTED = 58_000;

/** X-ray: three made-up portfolios, by position, region and sector weight. */
export const XRAY_EXAMPLES = [
  {
    name: "Three US tech stocks (50 / 30 / 20%)",
    weights: [0.5, 0.3, 0.2],
    regions: [1],
    sectors: [1],
    effectiveN: 2.6,
    score: 10,
    grade: "F",
  },
  {
    name: "Ten stocks, one of them 55%",
    weights: [0.55, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05],
    regions: [0.75, 0.15, 0.05, 0.05],
    sectors: [0.65, 0.1, 0.1, 0.05, 0.05, 0.05],
    effectiveN: 3.1,
    score: 43,
    grade: "C",
  },
  {
    name: "Ten equal stocks, four regions, six sectors",
    weights: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
    regions: [0.5, 0.3, 0.1, 0.1],
    sectors: [0.3, 0.2, 0.2, 0.1, 0.1, 0.1],
    effectiveN: 10,
    score: 80,
    grade: "A",
  },
] as const;
