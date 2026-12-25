import { useTranslation } from "react-i18next";
import { LocaleLink } from "@/components/LocaleLink";
import { ROUTE_SLUGS, stripLocale } from "@/lib/locale";
import { useLocation } from "react-router-dom";

// Links from one tool to the others, in the reader's language. Catalan slugs
// are the canonical ids LocaleLink translates from.
const TOOLS = [
  { to: "/radiografia", label: "xray.short" },
  { to: "/forecast", label: "nav.forecast" },
  { to: ROUTE_SLUGS.fifo.ca, label: "fifoPage.short" },
  { to: ROUTE_SLUGS.reverseDcf.ca, label: "tools.reverseDcfShort" },
  { to: ROUTE_SLUGS.dcf.ca, label: "tools.dcfShort" },
  { to: ROUTE_SLUGS.graham.ca, label: "tools.grahamShort" },
  { to: ROUTE_SLUGS.monteCarlo.ca, label: "tools.monteCarloShort" },
];

export function RelatedTools() {
  const { t } = useTranslation();
  const here = stripLocale(useLocation().pathname);
  const isHere = (to: string) =>
    to === here ||
    Object.values(ROUTE_SLUGS).some((s) => s.ca === to && Object.values(s).some((slug) => slug === here));
  return (
    <nav aria-label={t("tools.related")} className="space-y-3 border-t border-slate-200 pt-6">
      <h2 className="text-sm font-semibold text-slate-900">{t("tools.related")}</h2>
      <ul className="flex flex-wrap gap-2">
        {TOOLS.filter((x) => !isHere(x.to)).map((x) => (
          <li key={x.to}>
            <LocaleLink
              to={x.to}
              className="inline-block rounded-full border border-slate-200 px-3 py-1.5 text-sm text-slate-600 hover:border-slate-400 hover:text-slate-900"
            >
              {t(x.label)}
            </LocaleLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
