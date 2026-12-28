import { ROUTE_SLUGS, stripLocale, withLocale } from "./locale";

// The site's sections and the pages inside each one. The header (sections on
// top, the current section's pages underneath) and the phone drawer both read
// this list, so a page added here shows up in both.
//
// `label` is an i18n key; `to` is a neutral path that LocaleNavLink turns into
// the current language's URL.
export type NavItem = {
  to: string;
  label: string;
  /**
   * English-only landings: they have no ca/es version to link to, and they are
   * search landings rather than places you work, so the header leaves them out
   * and the drawer lists them on English pages (they'd be orphans otherwise).
   */
  enOnly?: boolean;
};
export type NavSection = { key: string; label: string; items: NavItem[] };

export const NAV_SECTIONS: NavSection[] = [
  {
    key: "portfolio",
    label: "nav.groups.portfolio",
    items: [
      { to: "/dashboard", label: "nav.dashboard" },
      { to: "/upload", label: "nav.upload" },
      { to: ROUTE_SLUGS.brokers.ca, label: "brokerPage.short" },
      { to: "/radiografia", label: "xray.short" },
      { to: "/forecast", label: "nav.forecast" },
      { to: "/etf-growth-calculator", label: "nav.etfGrowth", enOnly: true },
      { to: "/portfolio-tracker", label: "nav.portfolioTracker", enOnly: true },
    ],
  },
  {
    key: "stocks",
    label: "nav.groups.stocks",
    items: [
      { to: "/explore", label: "nav.explore" },
      { to: "/explore/compare", label: "nav.compare" },
    ],
  },
  {
    key: "models",
    label: "nav.groups.models",
    items: [
      { to: ROUTE_SLUGS.dcf.ca, label: "tools.dcfShort" },
      { to: ROUTE_SLUGS.reverseDcf.ca, label: "tools.reverseDcfShort" },
      { to: ROUTE_SLUGS.graham.ca, label: "tools.grahamShort" },
      { to: ROUTE_SLUGS.monteCarlo.ca, label: "tools.monteCarloShort" },
    ],
  },
  {
    key: "taxes",
    label: "nav.groups.taxes",
    items: [
      { to: "/taxes", label: "taxes.short" },
      { to: ROUTE_SLUGS.annualReport.ca, label: "annualReport.short" },
      { to: ROUTE_SLUGS.fifo.ca, label: "fifoPage.short" },
    ],
  },
  {
    key: "research",
    label: "nav.research",
    items: [{ to: "/research", label: "nav.research" }],
  },
];

/**
 * The section and page a URL belongs to, in any language. The longest match
 * wins: /explore/compare/a-vs-b is "compare", not "explore", though both paths
 * are a prefix of it.
 */
export function currentNav(pathname: string): { section: NavSection; item: NavItem } | null {
  const path = withLocale(stripLocale(pathname), "en").replace(/(.)\/$/, "$1");
  let best: { section: NavSection; item: NavItem; length: number } | null = null;
  for (const section of NAV_SECTIONS) {
    for (const item of section.items) {
      const to = withLocale(item.to, "en");
      if (path !== to && !path.startsWith(`${to}/`)) continue;
      if (!best || to.length > best.length) best = { section, item, length: to.length };
    }
  }
  return best && { section: best.section, item: best.item };
}
