import { useTranslation } from "react-i18next";
import { PageBand } from "@/components/PageBand";
import { LocaleLink } from "@/components/LocaleLink";
import { useLocale } from "@/components/LocaleLink";
import { useSeo } from "@/lib/seo";

// Real "not found" page, in the language of the URL that was asked for.
//
// It replaced a `<Navigate to="/">`: redirecting every unknown path to the home
// page told Google that /whatever-typo and / were the same page, and it meant a
// broken link looked like a working one. Vercel now answers genuinely unknown
// paths with a 404 status and a prerendered copy of this page (see vercel.json
// and scripts/prerender.mjs); this component is the client-side counterpart for
// a path the router cannot match after the app has booted.
export function NotFoundPage() {
  const { t } = useTranslation();
  const locale = useLocale();

  useSeo({
    title: t("notFound.title"),
    description: t("notFound.description"),
    // Never indexable, and never advertising alternates: this page has no
    // canonical identity of its own.
    noindex: true,
    alternates: [locale],
  });

  return (
    <PageBand
      title={
        <>
          <span className="mb-2 block text-7xl text-brand-500 sm:text-9xl">404</span>
          {t("notFound.heading")}
        </>
      }
      lead={<p>{t("notFound.body")}</p>}
    >
      <div className="mt-8 flex flex-wrap gap-3">
        <LocaleLink to="/" className="btn-primary px-5 py-2.5">
          {t("notFound.home")}
        </LocaleLink>
        <LocaleLink to="/explore" className="btn-dark px-5 py-2.5">
          {t("nav.explore")}
        </LocaleLink>
        <LocaleLink to="/research" className="btn-dark px-5 py-2.5">
          {t("nav.research")}
        </LocaleLink>
      </div>
    </PageBand>
  );
}
