import { useTranslation } from "react-i18next";
import type { Currency } from "@/lib/currency";
import { useDisplayCurrency } from "@/lib/preferences";

// EUR / USD toggle for the display currency (shared app-wide). GBP and CHF stay
// selectable on /account; if one of them is active it shows as a third chip so
// the toggle never hides the real state.
const MAIN: Currency[] = ["EUR", "USD"];
const SYMBOL: Record<string, string> = { EUR: "€", USD: "$", GBP: "£", CHF: "CHF" };

export function CurrencySwitcher({ withLabel = false }: { withLabel?: boolean }) {
  const { t } = useTranslation();
  const { currency, setCurrency } = useDisplayCurrency();
  const options = MAIN.includes(currency) ? MAIN : [...MAIN, currency];

  return (
    <div className="inline-flex items-center gap-2">
      {withLabel && (
        <span className="text-xs text-slate-500">{t("currencySwitcher.label")}</span>
      )}
      <div
        className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs"
        role="group"
        aria-label={t("currencySwitcher.aria")}
      >
        {options.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={currency === c}
            title={t(`currencySwitcher.name.${c}`)}
            onClick={() => setCurrency(c)}
            className={`whitespace-nowrap px-2 py-1 rounded ${
              currency === c ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <span aria-hidden>{SYMBOL[c]}</span>
            {/* Code hidden on narrow headers; still in the DOM for crawlers. */}
            <span className={withLabel ? "ml-1" : "ml-1 hidden sm:inline"}>{c}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
