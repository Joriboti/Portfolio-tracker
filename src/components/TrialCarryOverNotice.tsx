import { useTranslation } from "react-i18next";
import { trialPositionCount } from "@/lib/trial";

// Shown above the account's dashboard while the portfolio made before signing
// in is still only in this browser.
export function TrialCarryOverNotice({
  failed,
  onAdd,
  onDiscard,
  onRetry,
}: {
  failed: boolean;
  onAdd: () => void;
  onDiscard: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const count = trialPositionCount();
  return (
    <div className="mx-auto max-w-6xl px-4 pt-6">
      <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-brand-50/70 px-4 py-3">
        <p className="min-w-0 flex-1 basis-72 text-sm text-slate-700">
          {t(failed ? "trial.carry.failed" : "trial.carry.ask", { count })}
        </p>
        <button onClick={failed ? onRetry : onAdd} className="btn-primary px-3 py-1.5 text-xs">
          {t(failed ? "trial.carry.retry" : "trial.carry.add")}
        </button>
        <button onClick={onDiscard} className="btn-ghost px-3 py-1.5 text-xs">
          {t("trial.carry.discard")}
        </button>
      </div>
    </div>
  );
}
