import { useEffect, useState } from "react";
import { Navigate, useParams } from "react-router-dom";
import { LocaleLink, useLocale } from "@/components/LocaleLink";
import { useTranslation } from "react-i18next";
import { getResearchArticle, type ResearchArticle } from "@/lib/research";
import { Blocks } from "@/components/NotionBlocks";
import { useSeo } from "@/lib/seo";
import { ROUTE_SLUGS, localeUrl, withLocale } from "@/lib/locale";
import { LOGO_IMAGE, OG_IMAGE, SAME_AS, shareOnX } from "@/lib/brand";
import { editorialName } from "@/pages/trust";
import { articleLocales, resolveArticleLocale } from "@/lib/research-locales";
import { TickerBadge, TagPill, formatDate } from "./research";

// Every article shares one OG/Schema image, on our own domain. Article covers
// come from Notion — uploaded ones are ~1h-signed S3 URLs and linked ones point
// at press sites — so using them as og:image meant social cards and structured
// data referencing images we neither host nor have the right to distribute.
// The cover still renders in the page header; it just never leaves the page.

export function ResearchArticlePage() {
  const { t, i18n } = useTranslation();
  const { slug = "" } = useParams();
  const locale = useLocale();
  // This article is not written in the language of the URL. vercel.json 301s the
  // known cases at the edge; this handles an article added to the manifest after
  // the redirect list (and keeps in-app navigation honest) rather than rendering
  // English prose under a Spanish canonical.
  const shouldBe = resolveArticleLocale(slug, locale);
  const [state, setState] = useState<"loading" | "ready" | "notfound">(
    "loading",
  );
  const [article, setArticle] = useState<ResearchArticle | null>(null);
  // A Notion uploaded page-cover is a ~1h-signed URL that can expire; if it
  // fails to load, fall back to the branded banner instead of a broken image.
  const [coverFailed, setCoverFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    setCoverFailed(false);
    getResearchArticle(slug).then((a) => {
      if (cancelled) return;
      if (!a) {
        setState("notfound");
        return;
      }
      setArticle(a);
      setState("ready");
    });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  // Canonical/JSON-LD URL for THIS language variant — it used to be hardcoded to
  // the Catalan path, so the English and Spanish pages pointed their structured
  // data at a different URL than their canonical.
  const url = localeUrl(`/research/${slug}`, locale);
  const aboutUrl = localeUrl(ROUTE_SLUGS.about[locale], locale);
  useSeo({
    title: article
      ? `${article.title} | TrimmTrack`
      : t("research.fallbackTitle"),
    description: article?.summary,
    image: OG_IMAGE,
    // Only the languages this article is really written in. An unknown slug
    // (published in Notion since the last deploy) advertises just itself.
    alternates: articleLocales(slug).length ? articleLocales(slug) : [locale],
    jsonLd: article
      ? {
          "@context": "https://schema.org",
          "@type": "Article",
          headline: article.title,
          inLanguage: locale,
          datePublished: article.publishedAt ?? undefined,
          // No dateModified: the CMS records no edit date, and inventing one
          // would tell Google the piece was refreshed when it was not.
          image: OG_IMAGE,
          author: {
            "@type": "Organization",
            name: editorialName(locale),
            url: aboutUrl,
            sameAs: SAME_AS,
          },
          publisher: {
            "@type": "Organization",
            name: "TrimmTrack",
            url: localeUrl("/", locale),
            logo: { "@type": "ImageObject", url: LOGO_IMAGE, width: 512, height: 512 },
            sameAs: SAME_AS,
          },
          mainEntityOfPage: url,
        }
      : undefined,
  });

  if (shouldBe) {
    return <Navigate to={withLocale(`/research/${slug}`, shouldBe)} replace />;
  }

  if (state === "loading") {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 text-slate-400">
        {t("research.loadingArticle")}
      </div>
    );
  }

  if (state === "notfound" || !article) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <p className="text-slate-600">{t("research.notFound")}</p>
        <LocaleLink to="/research" className="btn-primary mt-4 inline-flex">
          ← {t("research.backToAll")}
        </LocaleLink>
      </div>
    );
  }

  return (
    <>
      <section className="bg-[#1d1510]">
        <div className="mx-auto max-w-6xl px-4 pb-12 pt-8 sm:pt-10">
          <LocaleLink to="/research" className="text-sm text-[#c9bda9] hover:text-[#f3ead9]">
            ← {t("research.backToAll")}
          </LocaleLink>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <TickerBadge ticker={article.ticker} />
            {article.publishedAt && (
              <span className="text-sm text-[#a99e8c]">{formatDate(article.publishedAt, i18n.language)}</span>
            )}
          </div>
          <h1 className="mt-4 max-w-4xl text-balance text-3xl font-semibold leading-[1.08] tracking-tight text-[#f3ead9] sm:text-5xl">
            {article.title}
          </h1>
          {article.summary && (
            <p className="mt-5 max-w-3xl text-lg leading-relaxed text-[#c9bda9]">{article.summary}</p>
          )}
          {/* Who wrote it, when, and where to check how we work — the signals a
              reader (and Google's quality guidelines) expect on a finance piece. */}
          <p className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#a99e8c]">
            <span>{editorialName(locale)}</span>
            <span aria-hidden>·</span>
            <LocaleLink to={ROUTE_SLUGS.about.ca} className="text-brand-300 hover:underline">
              {t("research.editorialLink")}
            </LocaleLink>
            <span aria-hidden>·</span>
            <a
              href={shareOnX(url, article.title)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-300 hover:underline"
            >
              {t("research.shareX")}
            </a>
          </p>
        </div>
      </section>
      <div className="mx-auto max-w-3xl px-4 pb-16 pt-10">
        {article.coverImage && !coverFailed && (
          <img
            src={article.coverImage}
            alt=""
            loading="lazy"
            onError={() => setCoverFailed(true)}
            className="mb-8 aspect-[16/7] w-full rounded-xl object-cover"
          />
        )}
        {article.tags.length > 0 && (
          <div className="mb-6 flex flex-wrap gap-1.5">
            {article.tags.map((tag) => (
              <TagPill key={tag} tag={tag} />
            ))}
          </div>
        )}

      <article className="max-w-[72ch] text-base">
        <Blocks blocks={article.blocks} />
      </article>

      {/* Acquisition CTA */}
      <div className="cta">
        <h2>
          {t("research.ctaTitle", {
            name: article.ticker || t("research.ctaCompany"),
          })}
        </h2>
        <p>{t("research.ctaBody")}</p>
        <LocaleLink to="/disclaimer" className="btn-primary mt-6 px-5 py-2.5">
          {t("research.ctaButton")} →
        </LocaleLink>
      </div>
      </div>
    </>
  );
}
