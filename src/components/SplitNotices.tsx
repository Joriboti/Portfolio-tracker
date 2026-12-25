import { useTranslation } from "react-i18next";
import type { SplitNotice } from "@/lib/splits";

// What the share counts went through: tickers brought to today's shares, and
// tickers left as written because the price paid didn't settle it.
export function SplitNotices({ adjusted, unclear }: { adjusted: SplitNotice[]; unclear: SplitNotice[] }) {
  const { t, i18n } = useTranslation();
  if (adjusted.length === 0 && unclear.length === 0) return null;
  const list = (items: SplitNotice[]) =>
    items
      .map(
        (n) =>
          `${n.ticker} (${n.splits
            .map(
              (s) =>
                `${s.numerator}:${s.denominator}, ${new Date(`${s.date}T00:00:00Z`).toLocaleDateString(i18n.language, { timeZone: "UTC" })}`,
            )
            .join("; ")})`,
      )
      .join(", ");
  return (
    <div className="space-y-2">
      {adjusted.length > 0 && (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-600">
          {t("dashboard.splits.adjusted", { list: list(adjusted) })}
        </p>
      )}
      {unclear.length > 0 && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          {t("dashboard.splits.unclear", { list: list(unclear) })}
        </p>
      )}
    </div>
  );
}
