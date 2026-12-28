import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CompanySearch } from "@/components/home/CompanySearch";
import { DashboardDemo } from "@/components/home/DashboardDemo";
import { FifoLots } from "@/components/home/FifoLots";
import { FutureFan } from "@/components/home/FutureFan";
import { ToolCompass } from "@/components/home/ToolCompass";
import { XrayDemo } from "@/components/home/XrayDemo";
import { LocaleLink, useLocale } from "@/components/LocaleLink";
import { hasTrial } from "@/lib/trial";
import { withLocale } from "@/lib/locale";
import { articleCardCopy, resolveArticleLocale } from "@/lib/research-locales";

import { useTranslation } from "react-i18next";
import { getResearchList, type ResearchCard } from "@/lib/research";
import { useSeo } from "@/lib/seo";
import { TickerBadge, TagPill } from "./research";

const TOOLS = [
  { key: "dashboard", to: "/dashboard" },
  { key: "build", to: "/upload" },
  { key: "explore", to: "/explore" },
  { key: "forecast", to: "/forecast" },
  { key: "taxes", to: "/taxes" },
  { key: "research", to: "/research" },
] as const;

// The home page lets you use the product before reading about it: every demo
// runs the same code as the tool it links to, on made-up holdings.
export function HomePage() {
  const { t } = useTranslation();
  useSeo({
    title: t("seo.homeTitle"),
    description: t("seo.homeDesc"),
  });
  // Someone who already built one here, without an account, goes back to it.
  // Read after mounting: the prerendered page knows nothing of this browser.
  const [mine, setMine] = useState(false);
  useEffect(() => setMine(hasTrial()), []);
  return (
    <div className="overflow-x-clip bg-[#f7f1e7]">
      {/* The portfolio dashboard is the product, so it opens the page. */}
      <section className="bg-[#1d1510]">
        <div className="mx-auto max-w-6xl px-4 pb-14 pt-10 sm:pb-20 sm:pt-14">
          <div className="grid gap-x-16 gap-y-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-end">
            <h1 className="text-balance font-display text-[2.6rem] font-semibold leading-[1.02] tracking-tight text-[#f3ead9] sm:text-6xl lg:text-[4rem]">
              {t("home.heroTitle")}
            </h1>
            <div>
              <p className="max-w-xl leading-relaxed text-[#c9bda9]">{t("home.heroSubtitle")}</p>
              <LocaleLink to={mine ? "/dashboard" : "/upload"} className="btn-primary mt-5 px-6 py-3 text-base">
                {t(mine ? "home.ctaOpen" : "home.ctaStart")}
              </LocaleLink>
            </div>
          </div>
          <div className="mt-9 sm:mt-11">
            <DashboardDemo />
          </div>
        </div>
      </section>

      <Band>
        <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-16">
          <div className="lg:order-2">
            <Heading title={t("home.xray.title")} body={t("home.xray.body")}>
              <LocaleLink to="/radiografia" className="btn-primary px-5 py-2.5">
                {t("home.xray.open")}
              </LocaleLink>
              <LocaleLink to="/radiografia?example=1" className="arrow-link self-center text-sm text-brand-700 hover:text-brand-800">
                {t("home.xray.example")}
              </LocaleLink>
            </Heading>
          </div>
          <XrayDemo />
        </div>
      </Band>

      <section className="bg-[#b0450f]">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:py-20">
          <div className="scroll-rise mb-10 grid gap-x-16 gap-y-4 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-end">
            <h2 className="max-w-3xl text-balance font-display text-3xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">
              {t("home.fifo.title")}
            </h2>
            <p className="max-w-xl leading-relaxed text-[#fde8d3]">{t("home.fifo.body")}</p>
          </div>
          <FifoLots />
          <LocaleLink to="/informe-fiscal-anual" className="arrow-link mt-8 inline-block font-semibold text-white">
            {t("home.fifo.report")}
          </LocaleLink>
        </div>
      </section>

      <section className="bg-[#1d1510] pt-16 sm:pt-20">
        <FutureFan />
      </section>

      <section className="bg-[#efe5d3]">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:py-20">
          <ToolCompass tools={TOOLS}>
            <div>
              <Heading title={t("home.tools.title")} body={t("home.tools.intro")} />
              <p className="mb-2 mt-8 text-sm text-slate-600">{t("home.search.or")}</p>
              <CompanySearch />
            </div>
          </ToolCompass>
        </div>
      </section>

      <Band>
        <Heading title={t("home.steps.title")} />
        <ol className="mt-8 grid gap-8 md:grid-cols-3">
          {(["1", "2", "3"] as const).map((n) => (
            <li key={n} className="scroll-rise border-t-2 border-slate-900 pt-4">
              <h3 className="font-display text-xl font-semibold text-slate-900">
                <span className="mr-2 text-brand-600">{n}</span>
                {t(`home.steps.s${n}t`)}
              </h3>
              <p className="mt-2 leading-relaxed text-slate-600">{t(`home.steps.s${n}d`)}</p>
            </li>
          ))}
        </ol>
      </Band>

      {/* Hides itself when there's nothing published. */}
      <RecentResearch />

      <section className="bg-[#1d1510]">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:py-20">
          <div className="flex flex-col items-start justify-between gap-8 lg:flex-row lg:items-end">
            <h2 className="max-w-2xl text-balance font-display text-4xl font-semibold leading-[1.05] tracking-tight text-[#f3ead9] sm:text-5xl">
              {t("home.close")}
            </h2>
            <LocaleLink to="/upload" className="btn-primary shrink-0 px-7 py-3.5 text-base">
              {t("home.ctaStart")}
            </LocaleLink>
          </div>
          <dl className="mt-12 grid gap-8 border-t border-white/15 pt-8 sm:grid-cols-3">
            {(["1", "2", "3"] as const).map((n) => (
              <div key={n}>
                <dt className="font-semibold text-[#f3ead9]">{t(`home.trust.t${n}t`)}</dt>
                <dd className="mt-1 text-sm leading-relaxed text-[#b3a793]">{t(`home.trust.t${n}d`)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    </div>
  );
}

function Band({ children }: { children: ReactNode }) {
  return <section className="mx-auto max-w-6xl px-4 py-16 sm:py-20">{children}</section>;
}

function Heading({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <div className="scroll-rise">
      <h2 className="text-balance font-display text-3xl font-semibold leading-tight tracking-tight text-slate-900 sm:text-4xl">
        {title}
      </h2>
      {body && <p className="mt-4 max-w-xl leading-relaxed text-slate-600 sm:text-lg">{body}</p>}
      {children && <div className="mt-6 flex flex-wrap gap-x-5 gap-y-3">{children}</div>}
    </div>
  );
}

// Landing showcase of the 3 newest published analyses. Fetches client-side and
// renders nothing if the CMS is empty or unreachable (graceful degradation).
function RecentResearch() {
  const { t } = useTranslation();
  const locale = useLocale();
  const [articles, setArticles] = useState<ResearchCard[]>([]);
  useEffect(() => {
    let cancelled = false;
    getResearchList().then(({ articles: a }) => {
      if (!cancelled) setArticles(a.slice(0, 3));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (articles.length === 0) return null;

  return (
    <section className="mx-auto max-w-6xl px-4 pb-16 sm:pb-20">
      <div className="flex items-end justify-between gap-4">
        <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl text-slate-900">
          {t("home.research.title")}
        </h2>
        <LocaleLink
          to="/research"
          className="shrink-0 arrow-link text-sm text-brand-700 hover:text-brand-800"
        >
          {t("home.research.seeAll")}
        </LocaleLink>
      </div>
      <div className="mt-6 grid gap-5 md:grid-cols-3">
        {articles.map((a) => {
          // Straight to the language the article is written in, so a ca/es
          // reader is not sent through a 301 (most articles are English-only).
          const written = resolveArticleLocale(a.slug, locale) ?? locale;
          const card = articleCardCopy(a.slug, locale);
          return (
          <Link
            key={a.slug}
            to={withLocale(`/research/${a.slug}`, written)}
            className="group flex flex-col items-start rounded-xl border border-[#e0d2b8] bg-[#fffdf8] p-5 transition duration-200 hover:-translate-y-1 hover:border-brand-400 motion-reduce:transform-none"
          >
            <TickerBadge ticker={a.ticker} />
            <h3 className="mt-3 font-display text-lg font-semibold leading-snug text-slate-900 group-hover:text-brand-700">
              {card?.title ?? a.title}
            </h3>
            <p className="mt-2 line-clamp-5 text-sm leading-relaxed text-slate-600">
              {card?.excerpt ?? a.summary}
            </p>
            {/* The card is translated; the article itself is not. Say so
                rather than letting the click be a surprise. */}
            {written !== locale && (
              <p className="mt-2 text-xs text-slate-600">
                {t("research.availableIn", { lang: t(`research.langNames.${written}`) })}
              </p>
            )}
            {a.tags.length > 0 && (
              <div className="mt-auto flex flex-wrap gap-1.5 pt-4">
                {a.tags.slice(0, 3).map((tag) => (
                  <TagPill key={tag} tag={tag} />
                ))}
              </div>
            )}
          </Link>
          );
        })}
      </div>
    </section>
  );
}
