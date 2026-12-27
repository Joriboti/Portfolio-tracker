import { useMemo } from "react";
import { localeUrl } from "@/lib/locale";
import { LocaleLink, useLocale } from "@/components/LocaleLink";

import { useTranslation } from "react-i18next";
import { PageBand, PageBody } from "@/components/PageBand";
import { PortfolioXray } from "@/components/PortfolioXray";
import { useSeo } from "@/lib/seo";
import { RelatedTools } from "@/components/tools/RelatedTools";
import { GuideFaqs, faqSchema } from "@/components/tools/ToolGuide";
import { XRAY_FAQS_EN, XrayGuideEn } from "@/components/tools/en-guides";

// Public, indexable landing for the Portfolio X-Ray ("Radiografia") tool: drop a
// broker Excel (parsed in the browser, never uploaded) or type a few holdings
// and get an instant diversification grade + a shareable card. Targets queries
// like "analizar mi cartera de inversión / radiografia cartera d'accions" and
// funnels into the anonymous trial dashboard. Mirrors calculadora-fifo.tsx.

const FAQ_KEYS = ["what", "etfs", "privacy", "grade", "free"] as const;
const STEP_KEYS = ["one", "two", "three"] as const;

export function RadiografiaPage() {
  const { t } = useTranslation();
  const locale = useLocale();

  const faqs = useMemo(
    () => [
      ...FAQ_KEYS.map((k) => ({ q: t(`xray.faq.${k}.q`), a: t(`xray.faq.${k}.a`) })),
      ...(locale === "en" ? XRAY_FAQS_EN : []),
    ],
    [t, locale],
  );

  const jsonLd = useMemo(
    () => ({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebApplication",
          name: t("xray.h1"),
          applicationCategory: "FinanceApplication",
          operatingSystem: "Web",
          url: localeUrl("/radiografia", locale),
          offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
        },
        faqSchema(faqs),
      ],
    }),
    [t, locale, faqs],
  );

  useSeo({
    title: t("xray.seoTitle"),
    description: t("xray.seoDesc"),
    jsonLd,
  });

  return (
    <>
      <PageBand overlap title={t("xray.h1")} lead={<p>{t("xray.lead")}</p>} />
      <PageBody overlap>
      <PortfolioXray />

      <ol className="mt-12 grid gap-8 sm:grid-cols-3">
        {STEP_KEYS.map((k, i) => (
          <li key={k} className="scroll-rise border-t-2 border-slate-900 pt-4">
            <p className="font-display text-xl font-semibold text-slate-900">
              <span className="mr-2 text-brand-600">{i + 1}</span>
              {t(`xray.steps.${k}.title`)}
            </p>
            <p className="mt-2 leading-relaxed text-slate-700">{t(`xray.steps.${k}.body`)}</p>
          </li>
        ))}
      </ol>

      <div className="guide mt-12">
      <section>
        <h2>{t("xray.whatTitle")}</h2>
        <p className="leading-relaxed text-slate-700">{t("xray.whatBody")}</p>
      </section>

      {locale === "en" && <XrayGuideEn />}

      <GuideFaqs title={t("xray.faqTitle")} faqs={faqs} />

      </div>

      <section className="cta">
        <h2>{t("xray.ctaTitle")}</h2>
        <p>{t("xray.ctaBody")}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <LocaleLink to="/explore" className="btn-primary px-5 py-2.5">
            {t("xray.exploreCta")}
          </LocaleLink>
          <LocaleLink to="/forecast" className="btn-ghost px-5 py-2.5">
            {t("xray.forecastCta")}
          </LocaleLink>
        </div>
      </section>

      <RelatedTools />

      <p className="mt-6 text-xs text-slate-500">{t("xray.disclaimer")}</p>
      </PageBody>
    </>
  );
}
