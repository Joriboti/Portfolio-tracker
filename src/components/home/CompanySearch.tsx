import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useLocale } from "@/components/LocaleLink";
import tickers from "@/data/tickers.json";
import { searchTickers } from "@/lib/api";
import { withLocale } from "@/lib/locale";

const KNOWN = tickers as { symbol: string; name: string }[];

/** Type a company or ticker, land on its page. */
export function CompanySearch() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const locale = useLocale();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const q = query.trim().toLowerCase();
    if (!q || busy) return;
    const known =
      KNOWN.find((c) => c.symbol.toLowerCase() === q) ??
      KNOWN.find((c) => c.name.toLowerCase().startsWith(q));
    let symbol = known?.symbol;
    if (!symbol) {
      setBusy(true);
      symbol = (await searchTickers(q).catch(() => []))[0]?.symbol;
      setBusy(false);
    }
    if (!symbol) return setMissing(true);
    navigate(withLocale(`/explore/${symbol.toLowerCase()}`, locale));
  }

  return (
    <form onSubmit={(e) => void submit(e)} role="search" className="max-w-md">
      <datalist id="home-companies">
        {KNOWN.map((c) => (
          <option key={c.symbol} value={c.symbol}>
            {c.name}
          </option>
        ))}
      </datalist>
      <div className="flex rounded-full border border-white/25 p-1 transition-colors focus-within:border-brand-400">
        <input
          list="home-companies"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setMissing(false);
          }}
          aria-label={t("home.search.label")}
          placeholder={t("home.search.label")}
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent pl-4 pr-2 text-base text-[#f3ead9] placeholder:text-[#a99e8c] focus:outline-none [&::-webkit-calendar-picker-indicator]:!hidden"
        />
        <button type="submit" disabled={busy} className="btn shrink-0 bg-[#f3ead9] text-slate-900 hover:bg-white focus-visible:ring-brand-500 focus-visible:ring-offset-[#1d1510]">
          {t("home.search.go")}
        </button>
      </div>
      <p role="status" className="px-4 text-sm text-[#f5ac6e]">
        {missing && <span className="mt-2 block">{t("home.search.missing")}</span>}
      </p>
    </form>
  );
}
