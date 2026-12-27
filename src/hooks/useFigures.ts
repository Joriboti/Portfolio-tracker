import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { numberLocale } from "@/lib/money";

/** Short figures for reading rather than for accounting. */
export function useFigures() {
  const { i18n } = useTranslation();
  return useMemo(() => {
    const locale = numberLocale(i18n.language);
    const f = (o: Intl.NumberFormatOptions) => {
      const nf = new Intl.NumberFormat(locale, o);
      return (v: number) => nf.format(v);
    };
    return {
      times: f({ maximumFractionDigits: 1, minimumFractionDigits: 1 }),
      price: f({ maximumFractionDigits: 2 }),
      share: f({ style: "percent", maximumFractionDigits: 0 }),
      signed: f({ style: "percent", maximumFractionDigits: 0, signDisplay: "exceptZero" }),
      points: f({ style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" }),
      years: f({ maximumFractionDigits: 1 }),
    };
  }, [i18n.language]);
}
