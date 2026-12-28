import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { BrokerFileList } from "@/components/BrokerFiles";
import { LocaleLink, useLocale } from "@/components/LocaleLink";
import { PageBand, PageBody } from "@/components/PageBand";
import { GuideFaqs, faqSchema } from "@/components/tools/ToolGuide";
import { RelatedTools } from "@/components/tools/RelatedTools";
import { ROUTE_SLUGS, localeUrl } from "@/lib/locale";
import { useSeo } from "@/lib/seo";

// Which brokers TrimmTrack reads, and how. The table says what the readers in
// src/lib/broker-files.ts and api/_ibkr-activity.ts really take from each one:
// change it when they change.

const BROKERS = [
  { name: "Interactive Brokers", how: "connection", dividends: "yes", fees: "yes", updates: "daily" },
  { name: "Trading 212", how: "file", dividends: "yes", fees: "yes", updates: "upload" },
  { name: "Trade Republic", how: "file", dividends: "yes", fees: "yes", updates: "upload" },
  { name: "Revolut", how: "file", dividends: "yes", fees: "notStated", updates: "upload" },
  { name: "DEGIRO", how: "file", dividends: "no", fees: "yes", updates: "upload" },
] as const;

const FAQ_KEYS = ["password", "trade", "t212", "disconnect", "price"] as const;

export function BrokersPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const faqs = useMemo(
    () => FAQ_KEYS.map((k) => ({ q: t(`brokerPage.faq.${k}.q`), a: t(`brokerPage.faq.${k}.a`) })),
    [t],
  );
  const jsonLd = useMemo(
    () => ({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebApplication",
          name: t("brokerPage.h1"),
          description: t("brokerPage.seoDesc"),
          applicationCategory: "FinanceApplication",
          operatingSystem: "Web",
          url: localeUrl(ROUTE_SLUGS.brokers.ca, locale),
          offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
        },
        faqSchema(faqs),
      ],
    }),
    [t, locale, faqs],
  );
  useSeo({ title: t("brokerPage.seoTitle"), description: t("brokerPage.seoDesc"), jsonLd });

  const list = (key: string) => t(key, { returnObjects: true }) as string[];
  return (
    <>
      <PageBand
        title={t("brokerPage.h1")}
        lead={<p>{t("brokerPage.lead")}</p>}
        aside={
          <LocaleLink to="/upload" className="btn-primary px-5 py-2.5">
            {t("brokerPage.ctaTop")}
          </LocaleLink>
        }
      />
      <PageBody>
        <section>
          <h2 className="section-title">{t("brokerPage.table")}</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  {["broker", "how", "trades", "dividends", "fees", "updates"].map((c) => (
                    <th key={c} className="text-left">{t(`brokerPage.cols.${c}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {BROKERS.map((b) => (
                  <tr key={b.name}>
                    <td className="font-medium text-slate-900">{b.name}</td>
                    <td>{t(`brokerPage.${b.how}`)}</td>
                    <td>{t("brokerPage.yes")}</td>
                    <td>{t(`brokerPage.${b.dividends}`)}</td>
                    <td>{t(`brokerPage.${b.fees}`)}</td>
                    <td>{t(`brokerPage.${b.updates}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <div className="guide mt-12">
          <section>
            <h2>{t("brokerPage.ibkrTitle")}</h2>
            <div className="space-y-3 leading-relaxed text-slate-700">
              <p>{t("brokerPage.ibkrBody")}</p>
              <ol className="list-decimal space-y-2 pl-5">
                {list("brokers.how").map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
          </section>
          <section>
            <h2>{t("brokerPage.filesTitle")}</h2>
            <div>
              <BrokerFileList />
            </div>
          </section>
          <section>
            <h2>{t("brokerPage.dupTitle")}</h2>
            <p className="leading-relaxed text-slate-700">{t("brokerPage.dup")}</p>
          </section>
          <section>
            <h2>{t("brokerPage.secTitle")}</h2>
            <p className="leading-relaxed text-slate-700">
              {t("brokerPage.sec")}{" "}
              <LocaleLink to={ROUTE_SLUGS.security.ca} className="font-medium text-brand-700 underline underline-offset-2">
                {t("brokerPage.secLink")}
              </LocaleLink>
            </p>
          </section>
          <section>
            <h2>{t("brokerPage.limTitle")}</h2>
            <ul className="list-disc space-y-2 pl-5 leading-relaxed text-slate-700">
              {list("brokerPage.lim").map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </section>
          <GuideFaqs title={t("brokerPage.faqTitle")} faqs={faqs} />
        </div>
        <RelatedTools />
      </PageBody>
    </>
  );
}
