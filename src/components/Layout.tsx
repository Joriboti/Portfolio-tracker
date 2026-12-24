import { useEffect, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { LocaleLink, useLocale } from "@/components/LocaleLink";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { CurrencySwitcher } from "./CurrencySwitcher";
import { AccountMenu } from "./AccountMenu";
import { Logo, Wordmark } from "./Logo";
import { useUser } from "@/hooks/useUser";
import { authClient } from "@/lib/auth";
import i18n, { HAD_LANGUAGE_CHOICE } from "@/lib/i18n";
import { ROUTE_SLUGS, isLocalizable, stripLocale, withLocale } from "@/lib/locale";
import { NAV_SECTIONS, currentNav, type NavItem } from "@/lib/nav";
import { X_HANDLE, X_URL } from "@/lib/brand";

// Keep the active i18next language in sync with the URL's locale prefix so a
// visitor landing directly on /ca/… or /es/… (e.g. from Google) sees the right
// language, and the prerenderer renders each locale URL in its own language.
// Bare (English-root) paths don't force a switch — the human's cached choice
// wins there; crawlers get the English snapshot from the prerender step.
// Runs once per page load: a first-time visitor whose browser asks for
// Catalan or Spanish is moved to that tree (see offerBrowserLanguage).
let firstRouteHandled = false;

function isAutomated(): boolean {
  if (typeof navigator === "undefined") return true;
  // The prerenderer (puppeteer) sets webdriver; crawlers announce themselves.
  return (
    navigator.webdriver === true ||
    /bot|crawl|spider|slurp|lighthouse|headless|preview/i.test(navigator.userAgent)
  );
}

/** ca/es when the browser's FIRST preference is one of them, else null. */
function browserLocale(): "ca" | "es" | null {
  const first = (navigator.languages?.[0] ?? navigator.language ?? "").slice(0, 2);
  return first === "ca" || first === "es" ? first : null;
}

function LocaleSync() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const first = !firstRouteHandled;
    firstRouteHandled = true;
    const seg = pathname.split("/")[1];
    const current = i18n.language?.slice(0, 2);
    if (seg === "ca" || seg === "es") {
      if (current !== seg) void i18n.changeLanguage(seg);
      return;
    }
    if (!isLocalizable(pathname)) return;
    // A bare (English-root) public URL opened with a cached ca/es choice would
    // render Catalan chrome around English content: the UI strings follow
    // i18n, but article cards, company insights, dates and every internal
    // link are keyed off the URL's locale. Move the reader to the URL of the
    // language they chose instead, so both agree and the canonical is right.
    // Crawlers and the prerenderer carry no cached choice, so their bare-path
    // render stays the deterministic English one.
    if (current === "ca" || current === "es") {
      navigate(withLocale(pathname, current) + search + hash, { replace: true });
      return;
    }
    // First visit ever, straight onto an English URL, from a browser that
    // asks for Catalan or Spanish first: take them to their language once.
    // Never for bots (Google must see the English page it was sent to), and
    // never again after they pick a language with the switcher.
    if (first && !HAD_LANGUAGE_CHOICE && !isAutomated()) {
      const wanted = browserLocale();
      if (wanted) {
        void i18n.changeLanguage(wanted);
        navigate(withLocale(pathname, wanted) + search + hash, { replace: true });
      }
    }
  }, [pathname, search, hash, navigate]);
  return null;
}

export function Layout() {
  const { t } = useTranslation();
  const { user } = useUser();
  const navigate = useNavigate();
  const location = useLocation();
  // The landing is a dark editorial page; header/footer follow it there so
  // the charcoal runs edge to edge. Every other route keeps the light chrome.
  // Match the home of every locale (/, /en, /es), not just the Catalan root.
  const dark = stripLocale(location.pathname) === "/";

  const here = currentNav(location.pathname);

  // Below lg the sections don't fit in the header; they live in this drawer.
  const [menuOpen, setMenuOpen] = useState(false);
  // Close the drawer whenever the route changes (a link inside it was followed).
  useEffect(() => setMenuOpen(false), [location.pathname]);
  // Escape closes it; lock body scroll while it's open.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [menuOpen]);

  async function signOut() {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const client = authClient as any;
      if (typeof client.signOut === "function") {
        await client.signOut();
      }
    } finally {
      navigate("/");
    }
  }

  return (
    <div className="min-h-full flex flex-col">
      <LocaleSync />
      <header
        className={`sticky top-0 z-40 border-b backdrop-blur ${
          dark
            ? "border-white/10 bg-[#2a1c12]/95"
            : "border-[#ece0cb] bg-[#f7f1e7]/95"
        }`}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label={t("nav.menu")}
            aria-expanded={menuOpen}
            className={`-ml-2 flex h-10 w-10 items-center justify-center rounded-full transition-colors lg:hidden ${
              dark ? "text-[#e9dcc4] hover:bg-white/10" : "text-slate-800 hover:bg-[#e9ddc8]"
            }`}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <line x1="3" y1="8" x2="21" y2="8" />
              <line x1="3" y1="16" x2="14" y2="16" />
            </svg>
          </button>
          <LocaleLink to="/" className="flex items-center gap-2.5 transition-opacity hover:opacity-80">
            <Logo className="h-8 w-8" light={dark} />
            <Wordmark className="text-lg" light={dark} />
          </LocaleLink>
          <nav aria-label={t("nav.menu")} className="ml-5 hidden h-full items-stretch lg:flex xl:ml-8">
            {NAV_SECTIONS.map((s) => {
              const active = here?.section === s;
              return (
                <LocaleLink
                  key={s.key}
                  to={s.items[0].to}
                  aria-current={active ? "true" : undefined}
                  className={`relative flex items-center whitespace-nowrap px-3 text-sm font-medium transition-colors ${
                    dark
                      ? "text-[#c9bda9] hover:text-[#f3ead9]"
                      : active
                        ? "text-slate-900"
                        : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  {t(s.label)}
                  {/* The compass's north needle, pointing at where you are. */}
                  {active && (
                    <svg
                      viewBox="0 0 12 10"
                      aria-hidden="true"
                      className="absolute bottom-0 left-1/2 h-2.5 w-3 -translate-x-1/2 text-brand-600"
                    >
                      <path d="M6 0 L12 10 L0 10 Z" fill="currentColor" />
                    </svg>
                  )}
                </LocaleLink>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2.5">
            {/* Phones: no room for the levers; they're in the drawer. */}
            <div className="hidden items-center gap-2.5 sm:flex">
              <CurrencySwitcher dark={dark} />
              <LanguageSwitcher dark={dark} />
            </div>
            {user ? (
              <AccountMenu email={user.email} onSignOut={() => void signOut()} dark={dark} />
            ) : (
              <LocaleLink to="/auth/sign-in" className="btn-primary whitespace-nowrap text-xs">
                {t("nav.signIn")}
              </LocaleLink>
            )}
          </div>
        </div>
        {here && here.section.items.length > 1 && (
          <SectionPages items={here.section.items} current={here.item} label={t(here.section.label)} />
        )}
      </header>

      <NavDrawer open={menuOpen} onClose={() => setMenuOpen(false)} loggedIn={!!user} />

      <main className={`flex-1 ${dark ? "bg-[#1c130c]" : ""}`}>
        <Outlet />
      </main>
      <footer
        className={
          dark ? "border-t border-white/10 bg-[#1a120b]" : "border-t border-[#ece0cb] bg-[#f7f1e7]"
        }
      >
        <div
          className={`mx-auto max-w-6xl px-4 py-4 text-xs flex flex-wrap justify-between gap-x-6 gap-y-3 ${
            dark ? "text-[#a99e8c]" : "text-slate-500"
          }`}
        >
          <span className="flex items-center gap-1.5">
            <Logo className="h-4 w-4" light={dark} />© {new Date().getFullYear()} TrimmTrack
          </span>
          <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <LocaleLink
              to="/radiografia"
              className={dark ? "hover:text-[#f3ead9]" : "hover:text-slate-700"}
            >
              {t("xray.short")}
            </LocaleLink>
            <LocaleLink
              to="/calculadora-fifo"
              className={dark ? "hover:text-[#f3ead9]" : "hover:text-slate-700"}
            >
              {t("fifoPage.short")}
            </LocaleLink>
            <LocaleLink
              to="/taxes"
              className={dark ? "hover:text-[#f3ead9]" : "hover:text-slate-700"}
            >
              {t("taxes.short")}
            </LocaleLink>
            <LocaleLink
              to={ROUTE_SLUGS.about.ca}
              className={dark ? "hover:text-[#f3ead9]" : "hover:text-slate-700"}
            >
              {t("footer.about")}
            </LocaleLink>
            <LocaleLink
              to={ROUTE_SLUGS.privacy.ca}
              className={dark ? "hover:text-[#f3ead9]" : "hover:text-slate-700"}
            >
              {t("footer.privacy")}
            </LocaleLink>
            <LocaleLink
              to={ROUTE_SLUGS.terms.ca}
              className={dark ? "hover:text-[#f3ead9]" : "hover:text-slate-700"}
            >
              {t("footer.terms")}
            </LocaleLink>
            <LocaleLink to="/disclaimer" className={dark ? "hover:text-[#f3ead9]" : "hover:text-slate-700"}>
              {t("footer.disclaimer")}
            </LocaleLink>
            {/* rel="me" is what identifies this profile as the site's own. */}
            <a
              href={X_URL}
              target="_blank"
              rel="me noopener noreferrer"
              aria-label={t("footer.xAria")}
              className={dark ? "hover:text-[#f3ead9]" : "hover:text-slate-700"}
            >
              {X_HANDLE}
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}

// Second row of the header: the pages of the section you are in. Scrolls
// sideways when they don't fit, starting with the current one in view.
function SectionPages({ items, current, label }: { items: NavItem[]; current: NavItem; label: string }) {
  const { t } = useTranslation();
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    const active = el?.querySelector<HTMLElement>("[aria-current]");
    if (el && active) el.scrollLeft = active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2;
  }, [current]);

  return (
    <nav aria-label={label} className="border-t border-[#ece0cb] bg-[#fffdf8]">
      <div
        ref={row}
        className="relative mx-auto flex max-w-6xl gap-6 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items
          .filter((it) => !it.enOnly)
          .map((it) => (
            <LocaleLink
              key={it.to}
              to={it.to}
              aria-current={it === current ? "page" : undefined}
              className={`whitespace-nowrap border-b-2 py-2.5 text-sm transition-colors ${
                it === current
                  ? "border-brand-600 font-semibold text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              {t(it.label)}
            </LocaleLink>
          ))}
      </div>
    </nav>
  );
}

// Left off-canvas navigation drawer, below lg. Its own light surface so it reads
// over both the light chrome and the dark landing. Backdrop click / Escape /
// route change all close it (the last two handled by the parent). `invisible`
// while closed keeps its links out of the tab order and its shadow off the page;
// they stay in the DOM, so crawlers still find every page from every page.
function NavDrawer({ open, onClose, loggedIn }: { open: boolean; onClose: () => void; loggedIn: boolean }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { pathname } = useLocation();
  const here = currentNav(pathname);

  const about = [
    { to: ROUTE_SLUGS.about.ca, label: "footer.about" },
    { to: ROUTE_SLUGS.privacy.ca, label: "footer.privacy" },
    { to: ROUTE_SLUGS.terms.ca, label: "footer.terms" },
  ];

  return (
    <>
      <div
        onClick={onClose}
        aria-hidden="true"
        className={`fixed inset-0 z-50 bg-black/40 transition-opacity duration-200 lg:hidden ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={t("nav.menu")}
        className={`fixed inset-y-0 left-0 z-50 flex w-80 max-w-[85vw] flex-col bg-[#f7f1e7] transition-[transform,visibility] duration-200 ease-out lg:hidden ${
          open ? "visible translate-x-0 shadow-2xl" : "invisible -translate-x-full"
        }`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between px-4">
          <LocaleLink to="/" onClick={onClose} className="flex items-center gap-2.5">
            <Logo className="h-8 w-8" />
            <Wordmark className="text-lg" />
          </LocaleLink>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("nav.close")}
            className="flex h-10 w-10 items-center justify-center rounded-full text-2xl leading-none text-slate-500 hover:bg-[#e9ddc8] hover:text-slate-900"
          >
            ×
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto border-t border-[#ece0cb] px-2 py-3">
          {NAV_SECTIONS.map((s) =>
            s.items.length === 1 ? (
              <DrawerLink
                key={s.key}
                to={s.items[0].to}
                label={t(s.label)}
                active={here?.section === s}
                onClick={onClose}
                top
              />
            ) : (
              <NavGroup
                key={s.key}
                label={t(s.label)}
                items={s.items.filter((it) => !it.enOnly || locale === "en")}
                current={here?.item}
                onNavigate={onClose}
              />
            ),
          )}
          <NavGroup label={t("nav.groups.about")} items={about} onNavigate={onClose} />
          {loggedIn && (
            <DrawerLink
              to="/account"
              label={t("nav.account")}
              active={pathname.startsWith("/account")}
              onClick={onClose}
              top
            />
          )}
        </nav>
        <div className="flex shrink-0 items-center justify-between border-t border-[#ece0cb] px-4 py-3 sm:hidden">
          <CurrencySwitcher />
          <LanguageSwitcher />
        </div>
      </aside>
    </>
  );
}

// A collapsible group of drawer links, closed unless it holds the page you are
// on. <details>/<summary> makes it keyboard- and screen-reader-accessible for
// free, and keeps the links in the DOM for crawlers either way.
function NavGroup({
  label,
  items,
  current,
  onNavigate,
}: {
  label: string;
  items: NavItem[];
  current?: NavItem;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  return (
    <details open={current != null && items.includes(current)} className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg px-3 py-2.5 font-display text-lg font-medium text-slate-900 hover:bg-[#efe5d3] [&::-webkit-details-marker]:hidden">
        {label}
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="text-slate-400 transition-transform duration-200 group-open:rotate-180"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </summary>
      <div className="mb-2">
        {items.map((it) => (
          <DrawerLink
            key={it.to}
            to={it.to}
            label={t(it.label)}
            active={it === current}
            onClick={onNavigate}
          />
        ))}
      </div>
    </details>
  );
}

function DrawerLink({
  to,
  label,
  active,
  onClick,
  top = false,
}: {
  to: string;
  label: string;
  active: boolean;
  onClick: () => void;
  /** A section of its own rather than a page inside one. */
  top?: boolean;
}) {
  return (
    <LocaleLink
      to={to}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`block rounded-lg px-3 hover:bg-[#efe5d3] ${
        top ? "py-2.5 font-display text-lg font-medium" : "py-2 pl-6 text-[15px]"
      } ${active ? "font-semibold text-brand-700" : top ? "text-slate-900" : "text-slate-600"}`}
    >
      {label}
    </LocaleLink>
  );
}
