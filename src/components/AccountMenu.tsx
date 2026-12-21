import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LocaleLink } from "./LocaleLink";

// The signed-in user as a disc with their initial. The email, the account page
// and signing out live behind it instead of taking up the header.
export function AccountMenu({
  email,
  onSignOut,
  dark,
}: {
  email?: string;
  onSignOut: () => void;
  dark: boolean;
}) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const row = "block w-full rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100";

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-label={t("nav.account")}
        title={email}
        onClick={() => setOpen((o) => !o)}
        className={`flex h-[38px] w-[38px] items-center justify-center rounded-full border-2 text-sm font-bold uppercase transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
          dark
            ? "border-[#f3ead9]/60 text-[#f3ead9] hover:border-[#f3ead9]"
            : "border-slate-900 text-slate-900 hover:border-brand-600 hover:text-brand-700"
        }`}
      >
        {email?.[0] ?? "•"}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-10 mt-2 w-64 rounded-xl border border-[#e0d2b8] bg-[#fffdf8] p-1.5 shadow-lg">
          {email && (
            <p className="truncate px-3 py-2 text-xs text-slate-500" title={email}>
              {email}
            </p>
          )}
          <LocaleLink to="/account" onClick={() => setOpen(false)} className={row}>
            {t("nav.account")}
          </LocaleLink>
          <button type="button" onClick={onSignOut} className={row}>
            {t("nav.signOut")}
          </button>
        </div>
      )}
    </div>
  );
}
