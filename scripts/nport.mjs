// Reads the portfolio a fund files with the SEC (Form N-PORT, primary_doc.xml).
// Kept apart from the script that downloads it so it can be tested offline.

const tag = (xml, name) => {
  const m = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${name}>`).exec(xml);
  return m ? m[1].trim() : null;
};

// Tencent, Alibaba and most large Chinese companies are registered in the Cayman
// Islands or Bermuda, and that is the country some funds report. The currency the
// share trades in says where the company really is.
const HAVENS = new Set(["KY", "BM", "VG"]);
const HAVEN_CURRENCY = { HKD: "CN", CNY: "CN", TWD: "TW" };

/**
 * Share of the fund's stocks in each country, summing to 1. Only long equity
 * positions count: cash, futures and securities lending are not a country bet.
 */
export function parseNport(xml) {
  const byCountry = {};
  let total = 0;
  let holdings = 0;
  for (const [, body] of xml.matchAll(/<(?:\w+:)?invstOrSec>([\s\S]*?)<\/(?:\w+:)?invstOrSec>/g)) {
    const value = Number(tag(body, "valUSD"));
    let country = tag(body, "invCountry");
    if (HAVENS.has(country)) {
      const currency = tag(body, "curCd") ?? /<(?:\w+:)?currencyConditional[^>]*\bcurCd="(\w+)"/.exec(body)?.[1];
      country = HAVEN_CURRENCY[currency] ?? country;
    }
    const cat = tag(body, "assetCat");
    if (cat !== "EC" && cat !== "EP") continue;
    if (!country || !(value > 0)) continue;
    byCountry[country] = (byCountry[country] ?? 0) + value;
    total += value;
    holdings++;
  }
  const countries = Object.fromEntries(
    Object.entries(byCountry)
      .map(([c, v]) => [c, v / total])
      .sort((a, b) => b[1] - a[1]),
  );
  return { asOf: tag(xml, "repPdDate"), seriesId: tag(xml, "seriesId"), holdings, countries };
}
