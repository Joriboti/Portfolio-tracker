import i18next from "i18next";
import { numberLocale } from "@/lib/money";

/** Money without cents: these are round example figures. */
export function money(v: number, currency: string, signed = false): string {
  return new Intl.NumberFormat(numberLocale(i18next.language), {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
    signDisplay: signed ? "exceptZero" : "auto",
    // Spanish and Catalan leave four-digit figures ungrouped by default, which
    // looks like a slip in a column next to "20.360 €".
    useGrouping: true,
  }).format(v);
}

export function percent(v: number, signed = false, digits = 1): string {
  return new Intl.NumberFormat(numberLocale(i18next.language), {
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(v);
}

export function decimal(v: number): string {
  return v.toLocaleString(numberLocale(i18next.language), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}
