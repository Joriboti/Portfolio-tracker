// The colours a portfolio's holdings are told apart by, on the home page's
// paper ground. Neighbours differ in lightness, not only in hue, so the bar
// still reads for someone who can't tell the oranges from the browns.
export const HOLDING_COLORS = [
  "#d1550f",
  "#f0a267",
  "#7a2f12",
  "#c99a5b",
  "#4b4336",
  "#ef8540",
  "#a98d6f",
  "#a9410f",
  "#dcc08e",
  "#6e5a3c",
  "#e76b1c",
  "#2f2a20",
];

export function holdingColor(i: number): string {
  return HOLDING_COLORS[i % HOLDING_COLORS.length];
}
