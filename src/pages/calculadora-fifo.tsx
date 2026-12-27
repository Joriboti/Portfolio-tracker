import { useMemo } from "react";
import { localeUrl } from "@/lib/locale";
import { LocaleLink, useLocale } from "@/components/LocaleLink";

import { useTranslation } from "react-i18next";
import { PageBand, PageBody } from "@/components/PageBand";
import { FifoCalculator } from "@/components/FifoCalculator";
import { useSeo } from "@/lib/seo";
import { RelatedTools } from "@/components/tools/RelatedTools";

// Public, indexable landing page for the FIFO realized-gain calculator. The
// calculator itself already lives inside /upload; this standalone page targets
// the search query ("calculadora FIFO acciones/criptos plusvalía") with real
// educational copy + FAQ schema, and funnels into the product via the CTA.

const FAQ_KEYS = ["what", "crypto", "partial", "tax"] as const;

export function FifoCalculatorPage() {
  const { t } = useTranslation();
  const locale = useLocale();

  const jsonLd = useMemo(
    () => ({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebApplication",
          name: t("fifoPage.h1"),
          applicationCategory: "FinanceApplication",
          operatingSystem: "Web",
          url: localeUrl("/calculadora-fifo", locale),
          offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
        },
        {
          "@type": "FAQPage",
          mainEntity: FAQ_KEYS.map((k) => ({
            "@type": "Question",
            name: t(`fifoPage.faq.${k}.q`),
            acceptedAnswer: { "@type": "Answer", text: t(`fifoPage.faq.${k}.a`) },
          })),
        },
      ],
    }),
    [t, locale],
  );

  useSeo({
    title: t("fifoPage.seoTitle"),
    description: t("fifoPage.seoDesc"),
    jsonLd,
  });

  return (
    <>
      <PageBand overlap title={t("fifoPage.h1")} lead={<p>{t("fifoPage.lead")}</p>} />
      <PageBody overlap>
      <FifoCalculator />

      <div className="guide mt-10">

      <section>
        <h2>{t("fifoPage.whatTitle")}</h2>
        <p className="leading-relaxed text-slate-700">{t("fifoPage.whatBody")}</p>
      </section>

      <section>
        <h2>{t("fifoPage.howTitle")}</h2>
        <p className="leading-relaxed text-slate-700">{t("fifoPage.howBody")}</p>
        <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 text-sm text-slate-700">
          <p className="font-medium text-slate-900">{t("fifoPage.exampleTitle")}</p>
          <p className="mt-1 leading-relaxed">{t("fifoPage.exampleBody")}</p>
        </div>
      </section>

      <section>
        <h2>{t("fifoPage.faqTitle")}</h2>
        <dl className="space-y-4">
          {FAQ_KEYS.map((k) => (
            <div key={k}>
              <dt className="font-semibold text-slate-900">{t(`fifoPage.faq.${k}.q`)}</dt>
              <dd className="mt-1 leading-relaxed text-slate-700">
                {t(`fifoPage.faq.${k}.a`)}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      </div>

      <section className="cta">
        <h2>{t("fifoPage.ctaTitle")}</h2>
        <p>{t("fifoPage.ctaBody")}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <LocaleLink to="/upload" className="btn-primary px-5 py-2.5">
            {t("fifoPage.ctaPrimary")}
          </LocaleLink>
          <LocaleLink to="/explore" className="btn-ghost px-5 py-2.5">
            {t("fifoPage.ctaSecondary")}
          </LocaleLink>
        </div>
      </section>

      <RelatedTools />

      <p className="mt-6 text-xs text-slate-500">{t("fifoPage.taxNote")}</p>
      </PageBody>
    </>
  );
}
