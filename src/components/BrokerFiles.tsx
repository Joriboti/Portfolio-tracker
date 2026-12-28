import { useTranslation } from "react-i18next";

const FILES = ["trading212", "traderepublic", "revolut", "degiro", "others"] as const;

/** Which export to download from each broker, and what gets left out. */
export function BrokerFileList() {
  const { t } = useTranslation();
  return (
    <>
      <p className="mt-3 max-w-2xl text-slate-600">{t("brokers.files.lead")}</p>
      <ul className="mt-4 max-w-3xl space-y-2">
        {FILES.map((f) => {
          const [name, ...how] = t(`brokers.files.${f}`).split(": ");
          return (
            <li key={f} className="text-slate-700">
              <strong className="font-semibold text-slate-900">{name}:</strong> {how.join(": ")}
            </li>
          );
        })}
      </ul>
      <p className="mt-4 max-w-2xl text-sm text-slate-600">{t("brokers.files.limits")}</p>
    </>
  );
}

/** The same list folded, under the drop zone. */
export function BrokerFiles() {
  const { t } = useTranslation();
  return (
    <details className="card group">
      <summary className="flex cursor-pointer items-center justify-between font-display text-lg font-semibold text-slate-900 marker:content-none">
        {t("brokers.files.title")}
        <span className="text-slate-400 transition-transform group-open:rotate-180">▾</span>
      </summary>
      <BrokerFileList />
    </details>
  );
}
