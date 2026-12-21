import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { SlideSwitch } from "./SlideSwitch";
import { LOCALES, type Locale, isLocalizable, stripLocale, withLocale } from "@/lib/locale";

// Switching language navigates to the EQUIVALENT page, not to the home page.
//
// It used to compare the path against a hand-kept MIRRORED list that had gone
// stale (/taxes and /radiografia were missing), so on those pages — and on every
// English-only tool page — changing language dumped the reader on the home page
// and lost their place. withLocale() knows the full route/slug table, so the only
// question left is whether this path is a localizable public page at all.
const NAME: Record<Locale, string> = { ca: "Català", es: "Español", en: "English" };

export function LanguageSwitcher({ dark }: { dark?: boolean }) {
  const { t, i18n } = useTranslation();
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const current = (i18n.language?.slice(0, 2) ?? "en") as Locale;

  async function choose(lng: Locale) {
    // Language first, URL second — LocaleSync reads i18n.language when the
    // path changes, and must see the new choice, not the old one.
    await i18n.changeLanguage(lng);
    // App/auth pages are deliberately language-neutral: switch the UI language
    // in place rather than inventing a /es URL for them.
    if (!isLocalizable(stripLocale(pathname))) return;
    navigate(withLocale(pathname, lng) + search + hash);
  }

  return (
    <SlideSwitch
      label={t("nav.language")}
      value={current}
      onChange={(lng) => void choose(lng)}
      dark={dark}
      options={LOCALES.map((l) => ({ value: l, text: l.toUpperCase(), name: NAME[l] }))}
    />
  );
}
