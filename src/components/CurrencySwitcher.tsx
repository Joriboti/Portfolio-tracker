import { useTranslation } from "react-i18next";
import type { Currency } from "@/lib/currency";
import { useDisplayCurrency } from "@/lib/preferences";
import { SlideSwitch } from "./SlideSwitch";

// EUR / USD lever for the display currency (shared app-wide). GBP and CHF stay
// selectable on /account; if one of them is active it shows as a third stop so
// the lever never hides the real state.
const MAIN: Currency[] = ["EUR", "USD"];
const SYMBOL: Record<string, string> = { EUR: "€", USD: "$", GBP: "£", CHF: "Fr" };

export function CurrencySwitcher({ dark }: { dark?: boolean }) {
  const { t } = useTranslation();
  const { currency, setCurrency } = useDisplayCurrency();
  const options = MAIN.includes(currency) ? MAIN : [...MAIN, currency];

  return (
    <SlideSwitch
      label={t("currencySwitcher.aria")}
      value={currency}
      onChange={setCurrency}
      dark={dark}
      options={options.map((c) => ({
        value: c,
        text: SYMBOL[c] ?? c,
        name: t(`currencySwitcher.name.${c}`),
      }))}
    />
  );
}
