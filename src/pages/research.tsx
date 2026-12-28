import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { LocaleLink, useLocale } from "@/components/LocaleLink";
import { withLocale } from "@/lib/locale";
import { articleCardCopy, resolveArticleLocale } from "@/lib/research-locales";

import { useTranslation } from "react-i18next";
import { getResearchList, type ResearchList } from "@/lib/research";
import tickers from "@/data/tickers.json";
import { ZoomImage } from "@/components/ZoomImage";
import { PageBand, PageBody } from "@/components/PageBand";
import { ResearchWordmark } from "@/components/Logo";
import { useSeo } from "@/lib/seo";

const COMPANY_NAMES = new Map(tickers.map((c) => [c.symbol, c.name]));

const DATE_LOCALES: Record<string, string> = {
  ca: "ca-ES",
  es: "es-ES",
  en: "en-GB",
};

export function formatDate(iso: string | null, lang: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString(
      DATE_LOCALES[lang.slice(0, 2)] ?? "ca-ES",
      {
        year: "numeric",
        month: "long",
        day: "numeric",
      },
    );
  } catch {
    return iso;
  }
}

export function TickerBadge({ ticker }: { ticker: string }) {
  if (!ticker) return null;
  return (
    <span className="inline-flex items-center rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
      {ticker}
    </span>
  );
}

export function TagPill({ tag }: { tag: string }) {
  return (
    <span className="rounded-full border border-brand-100 bg-brand-50 px-2 py-0.5 text-[11px] text-brand-700">
      {tag}
    </span>
  );
}

export function ResearchPage() {
  const { t, i18n } = useTranslation();
  const locale = useLocale();
  const [list, setList] = useState<ResearchList | null>(null);
  // Pictures whose link has run out.
  const [failed, setFailed] = useState<string[]>([]);
  const articles = list?.articles ?? null;
  const companies = (list?.companies ?? []).filter((c) => COMPANY_NAMES.has(c));

  useSeo({
    title: t("seo.researchTitle"),
    description: t("seo.researchDesc"),
  });

  useEffect(() => {
    let cancelled = false;
    getResearchList().then((a) => {
      if (!cancelled) setList(a);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <PageBand
        title={t("research.title")}
        lead={<p>{t("research.subtitle")}</p>}
        aside={<div className="lg:flex lg:justify-end"><ResearchWordmark light /></div>}
      />
      <PageBody>
      {articles === null ? (
        <p className="text-slate-400">{t("research.loading")}</p>
      ) : articles.length === 0 ? (
        <div className="card text-center text-slate-500">
          {t("research.empty")}
        </div>
      ) : (
        <div className="grid items-start gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {articles.map((a) => {
            // Link straight to the language the article is actually written in.
            // Linking to the current locale's path would send every reader (and
            // every crawler) of the ca/es listing through a 301, because most
            // articles exist in English only.
            const written = resolveArticleLocale(a.slug, locale) ?? locale;
            const card = articleCardCopy(a.slug, locale);
            const title = card?.title ?? a.title;
            const charts = (a.charts ?? []).filter((c) => !failed.includes(c));
            return (
            <div
              key={a.slug}
              className="card rise group relative flex flex-col hover:border-brand-400 sm:p-5"
            >
              {a.coverImage && (
                <img
                  src={a.coverImage}
                  alt=""
                  loading="lazy"
                  // Notion uploaded covers are ~1h-signed URLs; hide cleanly if expired.
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                  className="mb-4 h-40 w-full rounded-lg object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transform-none"
                />
              )}
              <div className="flex items-center gap-2">
                <TickerBadge ticker={a.ticker} />
                {a.publishedAt && (
                  <span className="text-xs text-slate-400">
                    {formatDate(a.publishedAt, i18n.language)}
                  </span>
                )}
              </div>
              <h2 className="mt-2 text-lg font-semibold text-slate-900 group-hover:text-brand-700">
                {/* Covers the card, so all of it opens the article except the charts. */}
                <Link to={withLocale(`/research/${a.slug}`, written)} className="after:absolute after:inset-0 after:rounded-xl">
                  {title}
                </Link>
              </h2>
              <p className="mt-1 flex-1 text-sm leading-relaxed text-slate-600">
                {card?.excerpt ?? a.summary}
              </p>
              {charts.length > 0 && (
                <div className="relative z-10 mt-4 flex gap-2">
                  {charts.map((c) => (
                    <ZoomImage
                      key={c}
                      src={c}
                      alt={title}
                      onError={() => setFailed((f) => [...f, c])}
                      className="min-w-0 flex-1 p-1.5"
                      imgClassName="h-32 w-full object-contain"
                    />
                  ))}
                </div>
              )}
              {/* Translated card, untranslated article: say which language the
                  reader is about to land in instead of surprising them. */}
              {written !== locale && (
                <p className="mt-2 text-xs font-medium text-slate-400">
                  {t("research.availableIn", { lang: t(`research.langNames.${written}`) })}
                </p>
              )}
              {a.tags.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {a.tags.map((tag) => (
                    <TagPill key={tag} tag={tag} />
                  ))}
                </div>
              )}
              <span className="mt-4 text-sm font-medium text-brand-700">
                {t("research.read")} →
              </span>
            </div>
            );
          })}
        </div>
      )}
      {companies.length > 0 && (
        <section className="mt-14">
          <h2 className="section-title">{t("research.notesTitle")}</h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">{t("research.notesBody")}</p>
          <ul className="mt-5 flex flex-wrap gap-2">
            {companies.map((c) => (
              <li key={c}>
                <LocaleLink to={`/explore/${c.toLowerCase()}`} className="chip">
                  {COMPANY_NAMES.get(c)}
                </LocaleLink>
              </li>
            ))}
          </ul>
        </section>
      )}
      </PageBody>
    </>
  );
}
