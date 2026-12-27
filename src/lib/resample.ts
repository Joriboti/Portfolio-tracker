/**
 * `series` read off at `points` evenly spaced places, so two curves of
 * different lengths can be drawn on the same number of points and glide from
 * one to the other.
 */
export function resample(series: number[], points: number): number[] {
  return Array.from({ length: points }, (_, i) => {
    const at = (i / (points - 1)) * (series.length - 1);
    const lo = Math.floor(at);
    const hi = Math.min(series.length - 1, lo + 1);
    return series[lo] + (series[hi] - series[lo]) * (at - lo);
  });
}
