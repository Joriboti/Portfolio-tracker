import { searchTickers } from "./api";
import { resolveIsins } from "./broker-files";
import { parseWorkbook, withTickers, type ParsedWorkbook } from "./excel-parser";

/**
 * Reads a portfolio file and finds the tickers of the securities it names by
 * ISIN. The file stays in the browser: only those codes are sent.
 */
export async function readPortfolioFile(
  buffer: ArrayBuffer,
  options: { fallbackCurrency?: string } = {},
): Promise<ParsedWorkbook> {
  const parsed = parseWorkbook(buffer, options);
  if (Object.keys(parsed.isins).length === 0) return parsed;
  const { tickers, unknown } = await resolveIsins(parsed.isins, searchTickers);
  return withTickers(parsed, tickers, unknown);
}
