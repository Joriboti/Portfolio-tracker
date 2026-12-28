import { describe, expect, it } from "vitest";
import { HOLDING_COLORS, holdingColor } from "./palette";

type Rgb = number[];
const linear = (hex: string): Rgb =>
  [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });

function oklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

// How the two common kinds of colour blindness see it (Machado et al., 2009).
const SIGHT: Record<string, number[][]> = {
  full: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};

function apart(a: string, b: string, sight: string): number {
  const [x, y] = [a, b].map((h) => {
    const c = linear(h);
    return oklab(SIGHT[sight].map((row) => Math.min(1, Math.max(0, row.reduce((s, k, i) => s + k * c[i], 0)))));
  });
  return 100 * Math.hypot(...x.map((v, i) => v - y[i]));
}

describe("holding colours", () => {
  it("keeps pieces that touch apart, colour-blind readers included", () => {
    for (let i = 1; i < HOLDING_COLORS.length; i++) {
      const [a, b] = [HOLDING_COLORS[i - 1], HOLDING_COLORS[i]];
      expect(apart(a, b, "full"), `${a} ${b}`).toBeGreaterThan(15);
      expect(apart(a, b, "protan"), `${a} ${b} protan`).toBeGreaterThan(8);
      expect(apart(a, b, "deutan"), `${a} ${b} deutan`).toBeGreaterThan(8);
    }
  });

  it("does not repeat a colour within the sixteen pieces of the pie", () => {
    expect(new Set(Array.from({ length: 16 }, (_, i) => holdingColor(i))).size).toBe(16);
  });
});
