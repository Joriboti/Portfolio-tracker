import { useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { LocaleLink, LocaleNavLink, useLocale, useLocalePath } from "@/components/LocaleLink";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { CurrencySwitcher } from "./CurrencySwitcher";
import { Logo, Wordmark } from "./Logo";
import { useUser } from "@/hooks/useUser";
import { authClient } from "@/lib/auth";
import i18n, { HAD_LANGUAGE_CHOICE } from "@/lib/i18n";
import { ROUTE_SLUGS, isLocalizable, stripLocale, withLocale } from "@/lib/locale";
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

  // Section navigation now lives in a left off-canvas drawer instead of an inline
  // top nav, so the header stays minimal (and mobile finally gets a real menu).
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
            ? "border-white/10 bg-[#2a1c12]/85 supports-[backdrop-filter]:bg-[#2a1c12]/70"
            : "border-[#ece0cb] bg-[#f7f1e7]/85 supports-[backdrop-filter]:bg-[#f7f1e7]/70"
        }`}
      >
        <div className="mx-auto max-w-6xl px-4 py-3 flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label={t("nav.menu")}
            aria-expanded={menuOpen}
            className={`-ml-1 rounded-md p-2 transition-colors ${
              dark ? "text-[#e9dcc4] hover:bg-white/10" : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
          <LocaleLink to="/" className="flex items-center gap-2.5 transition-opacity hover:opacity-80">
            <Logo className="h-8 w-8" />
            <Wordmark className="text-lg" light={dark} />
          </LocaleLink>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            {/* Phones: no room next to the language switch; it's in the menu. */}
            <div className="hidden sm:block">
              <CurrencySwitcher />
            </div>
            <LanguageSwitcher />
            {user ? (
              <>
                <LocaleNavLink
                  to="/account"
                  className={`hidden text-sm sm:inline ${
                    dark ? "text-[#c9bda9] hover:text-[#f3ead9]" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {user.email ?? t("nav.account")}
                </LocaleNavLink>
                <button
                  onClick={() => void signOut()}
                  className={`text-sm ${
                    dark ? "text-[#a99e8c] hover:text-[#f3ead9]" : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  {t("nav.signOut")}
                </button>
              </>
            ) : (
              <LocaleLink to="/auth/sign-in" className="btn-primary text-xs px-3 py-1.5">
                {t("nav.signIn")}
              </LocaleLink>
            )}
          </div>
        </div>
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
          className={`mx-auto max-w-6xl px-4 py-4 text-xs flex justify-between ${
            dark ? "text-[#a99e8c]" : "text-slate-500"
          }`}
        >
          <span className="flex items-center gap-1.5">
            <Logo className="h-4 w-4" />© {new Date().getFullYear()} TrimmTrack
          </span>
          <span className="flex items-center gap-3">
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

// Left off-canvas navigation drawer. Its own light surface so it reads over both
// the light chrome and the dark landing. Backdrop click / Escape / route change
// all close it (the last two handled by the parent).
function NavDrawer({ open, onClose, loggedIn }: { open: boolean; onClose: () => void; loggedIn: boolean }) {
  const { t } = useTranslation();
  const locale = useLocale();

  // The drawer is grouped: a short flat list of the main sections, then
  // collapsible groups for the tool landings. Ungrouped, the twelve links read
  // as one undifferentiated column and the four valuation calculators (added
  // when ca/es got their own keyword pages) made it longer than the viewport on
  // a phone. Groups start CLOSED so the drawer opens short; the group holding
  // the current page opens itself (see NavGroup).
  //
  // LocaleNavLink turns each neutral slug into the current language's URL
  // (/calculadora-dcf → /dcf-calculator), so these are written once.
  const sections = [
    { to: "/dashboard", label: t("nav.dashboard") },
    { to: "/upload", label: t("nav.upload") },
    { to: "/explore", label: t("nav.explore") },
    { to: "/explore/compare", label: t("nav.compare") },
    { to: "/research", label: t("nav.research") },
  ];
  const groups = [
    {
      key: "models",
      label: t("nav.groups.models"),
      items: [
        { to: "/calculadora-dcf", label: t("tools.dcfShort") },
        { to: "/dcf-invers", label: t("tools.reverseDcfShort") },
        { to: "/numero-de-graham", label: t("tools.grahamShort") },
        { to: "/simulador-monte-carlo", label: t("tools.monteCarloShort") },
      ],
    },
    {
      key: "portfolio",
      label: t("nav.groups.portfolio"),
      items: [
        { to: "/radiografia", label: t("xray.short") },
        { to: "/forecast", label: t("nav.forecast") },
        // The two English-only landings. They are in the sitemap and
        // prerendered, yet nothing on the site linked to either — an orphan
        // Google knows about only from the sitemap. English pages only: these
        // URLs have no ca/es version to send a Catalan or Spanish reader to.
        ...(locale === "en"
          ? [
              { to: "/etf-growth-calculator", label: t("nav.etfGrowth") },
              { to: "/portfolio-tracker", label: t("nav.portfolioTracker") },
            ]
          : []),
      ],
    },
    {
      key: "taxes",
      label: t("nav.groups.taxes"),
      items: [
        { to: "/taxes", label: t("nav.taxes") },
        { to: "/calculadora-fifo", label: t("fifoPage.short") },
      ],
    },
    {
      key: "about",
      label: t("nav.groups.about"),
      items: [
        { to: ROUTE_SLUGS.about.ca, label: t("footer.about") },
        { to: ROUTE_SLUGS.privacy.ca, label: t("footer.privacy") },
        { to: ROUTE_SLUGS.terms.ca, label: t("footer.terms") },
      ],
    },
  ];

  return (
    <>
      <div
        onClick={onClose}
        aria-hidden="true"
        className={`fixed inset-0 z-50 bg-black/40 transition-opacity duration-200 ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={t("nav.menu")}
        className={`fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-[#f7f1e7] shadow-2xl transition-transform duration-200 ease-out ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-[#ece0cb] px-4 py-3">
          <LocaleLink to="/" onClick={onClose} className="flex items-center gap-2.5">
            <Logo className="h-7 w-7" />
            <Wordmark className="text-base" />
          </LocaleLink>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("nav.close")}
            className="rounded-md px-2 text-2xl leading-none text-slate-400 hover:text-slate-700"
          >
            ×
          </button>
        </div>
        <div className="border-b border-[#ece0cb] px-4 py-2.5 sm:hidden">
          <CurrencySwitcher withLabel />
        </div>
        <nav className="flex-1 overflow-y-auto p-2">
          {sections.map((it) => (
            <DrawerItem key={it.to} to={it.to} label={it.label} onClick={onClose} />
          ))}
          <div className="my-2 border-t border-[#ece0cb]" />
          {groups.map((g) => (
            <NavGroup key={g.key} label={g.label} items={g.items} onNavigate={onClose} />
          ))}
          {loggedIn && (
            <>
              <div className="my-2 border-t border-[#ece0cb]" />
              <DrawerItem to="/account" label={t("nav.account")} onClick={onClose} />
            </>
          )}
        </nav>
      </aside>
    </>
  );
}

// A collapsible group of drawer links.
//
// Closed by default, EXCEPT when it contains the page you are on — otherwise
// opening the menu from /es/calculadora-dcf would hide where you are. Rendered
// with <details>/<summary> so it works before hydration and is keyboard- and
// screen-reader-accessible for free; `open` is set from the route rather than
// held in state, so it stays right after client-side navigation.
//
// The links are in the DOM whether or not the group is expanded — a crawler
// still sees every one of them, which is the point of putting the tool landings
// in the nav at all.
function NavGroup({
  label,
  items,
  onNavigate,
}: {
  label: string;
  items: { to: string; label: string }[];
  onNavigate: () => void;
}) {
  const { pathname } = useLocation();
  const localize = useLocalePath();
  const holdsCurrent = items.some((it) => pathname === localize(it.to));

  return (
    <details open={holdsCurrent} className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between rounded-md px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 transition-colors hover:bg-slate-100 [&::-webkit-details-marker]:hidden">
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
          className="transition-transform duration-200 group-open:rotate-180"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </summary>
      <div className="mb-1 ml-2 border-l border-[#ece0cb] pl-2">
        {items.map((it) => (
          <DrawerItem key={it.to} to={it.to} label={it.label} onClick={onNavigate} />
        ))}
      </div>
    </details>
  );
}

function DrawerItem({ to, label, onClick }: { to: string; label: string; onClick: () => void }) {
  return (
    <LocaleNavLink
      to={to}
      end={to === "/"}
      onClick={onClick}
      className={({ isActive }) =>
        `block rounded-md px-3 py-2 text-sm transition-colors ${
          isActive ? "bg-brand-50 font-medium text-brand-700" : "text-slate-700 hover:bg-slate-100"
        }`
      }
    >
      {label}
    </LocaleNavLink>
  );
}
