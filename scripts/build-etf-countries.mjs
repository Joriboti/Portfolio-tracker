// Rebuilds src/data/etf-countries.ts: how the reference ETFs split by country,
// summed from the full portfolios they file with the SEC (Form N-PORT).
//
// Run it by hand every few months: node scripts/build-etf-countries.mjs
//
// The SEC lets anyone copy and redistribute what is on sec.gov, asks for a
// User-Agent that says who is calling, and allows 10 requests a second. This
// makes about 30 in total. Funds report with a lag of a few months.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseNport } from "./nport.mjs";

const FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/data/etf-countries.ts",
);
// Same identification as api/_edgar-core.ts.
const UA = process.env.SEC_USER_AGENT ?? "TrimmTrack research bot (+https://www.trimmtrack.com)";

/** Index key (see src/lib/etf-index.ts) → the US fund that stands for it. */
const FUNDS = {
  "msci-world": ["URTH", "iShares MSCI World ETF"],
  "msci-acwi": ["ACWI", "iShares MSCI ACWI ETF"],
  "ftse-global": ["VT", "Vanguard Total World Stock ETF"],
  "sp-500": ["IVV", "iShares Core S&P 500 ETF"],
  "nasdaq-100": ["QQQM", "Invesco NASDAQ 100 ETF"],
  "us-total": ["VTI", "Vanguard Total Stock Market ETF"],
  "world-ex-us": ["VXUS", "Vanguard Total International Stock ETF"],
  "msci-em": ["IEMG", "iShares Core MSCI Emerging Markets ETF"],
  "ftse-em": ["VWO", "Vanguard FTSE Emerging Markets ETF"],
  "msci-europe": ["IEUR", "iShares Core MSCI Europe ETF"],
  "ftse-europe": ["VGK", "Vanguard FTSE Europe ETF"],
  "msci-japan": ["EWJ", "iShares MSCI Japan ETF"],
};

async function get(url) {
  await new Promise((r) => setTimeout(r, 250));
  const r = await fetch(url, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.text();
}

const mf = JSON.parse(await get("https://www.sec.gov/files/company_tickers_mf.json"));
const col = (n) => mf.fields.indexOf(n);
const bySymbol = new Map(mf.data.map((row) => [row[col("symbol")], row]));

const indexes = {};
for (const [key, [ticker, fundName]] of Object.entries(FUNDS)) {
  const row = bySymbol.get(ticker);
  if (!row) throw new Error(`${ticker} is not in the SEC fund list`);
  const seriesId = row[col("seriesId")];
  const feed = await get(
    `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${seriesId}&type=NPORT-P&count=10&output=atom`,
  );
  const href = /<filing-href>([^<]+)<\/filing-href>/.exec(feed)?.[1];
  if (!href) throw new Error(`${ticker}: no N-PORT filing found`);
  const dir = href.slice(0, href.lastIndexOf("/"));
  const p = parseNport(await get(`${dir}/primary_doc.xml`));
  if (p.seriesId !== seriesId || !p.asOf || p.holdings < 50) {
    throw new Error(`${ticker}: unexpected filing (${p.seriesId}, ${p.asOf}, ${p.holdings})`);
  }
  // Four decimals; countries under 0.01% carry no information.
  const kept = Object.entries(p.countries).filter(([, w]) => w >= 0.0001);
  const sum = kept.reduce((s, [, w]) => s + w, 0);
  indexes[key] = {
    fund: ticker,
    fundName,
    asOf: p.asOf,
    filing: `${dir}/`,
    countries: Object.fromEntries(kept.map(([c, w]) => [c, Number((w / sum).toFixed(4))])),
  };
  console.log(ticker, p.asOf, p.holdings, Object.entries(indexes[key].countries).slice(0, 5));
}

// Keep the header comment; only the object after it is ours to rewrite.
const START = "export default ";
const source = readFileSync(FILE, "utf8");
const header = source.slice(0, source.indexOf(START) + START.length);
writeFileSync(FILE, `${header}${JSON.stringify({ indexes }, null, 2)};\n`, "utf8");
console.log(`[etf-countries] ${Object.keys(indexes).length} funds → ${path.relative(process.cwd(), FILE)}`);
