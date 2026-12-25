export function parseNport(xml: string): {
  asOf: string | null;
  seriesId: string | null;
  holdings: number;
  countries: Record<string, number>;
};
