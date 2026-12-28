// The colours a portfolio's holdings are told apart by, on the paper ground.
// The first eight are eight different hues; the next eight are lighter and
// darker ones for longer portfolios. The order matters: pieces that touch stay
// apart for colour-blind readers too (palette.test.ts checks it).
export const HOLDING_COLORS = [
  "#d9590f",
  "#1f6fb5",
  "#c23b6b",
  "#d99a00",
  "#0a8a72",
  "#9c3a1c",
  "#6a4fb3",
  "#5f8f2e",
  "#b7a6e6",
  "#57504a",
  "#eda3bd",
  "#2f4d12",
  "#8fd0bf",
  "#6b4a00",
  "#8fbde6",
  "#f3a672",
];

export function holdingColor(i: number): string {
  return HOLDING_COLORS[i % HOLDING_COLORS.length];
}
