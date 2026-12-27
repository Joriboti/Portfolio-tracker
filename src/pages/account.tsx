import { AccountView } from "@neondatabase/neon-js/auth/react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PageBand, PageBody } from "@/components/PageBand";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { SUPPORTED_CURRENCIES } from "@/lib/currency";
import { useDisplayCurrency } from "@/lib/preferences";
import { AuthGuard } from "@/components/AuthGuard";
import { AuthShell } from "@/components/AuthShell";

function AccountInner() {
  const { t } = useTranslation();
  const { pathname } = useParams<{ pathname: string }>();
  const { currency, setCurrency } = useDisplayCurrency();
  const path = (pathname ?? "settings").trim() || "settings";

  return (
    <>
      <PageBand title={t("account.title")} />
      <PageBody className="space-y-6">

      <section className="card">
        <h2 className="section-title mb-4">
          {t("account.preferences")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col items-start gap-1">
            <span className="text-sm text-slate-600">
              {t("account.language")}
            </span>
            <LanguageSwitcher />
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-sm text-slate-600">
              {t("account.displayCurrency")}
            </span>
            <select
              className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm"
              value={currency}
              onChange={(e) =>
                setCurrency(
                  e.target.value as (typeof SUPPORTED_CURRENCIES)[number],
                )
              }
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section>
        <AuthShell>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <AccountView path={path as any} />
        </AuthShell>
      </section>
      </PageBody>
    </>
  );
}

export function AccountPage() {
  return (
    <AuthGuard>
      <AccountInner />
    </AuthGuard>
  );
}
