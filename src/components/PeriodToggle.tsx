import { useTranslation } from "react-i18next";
import { Choice } from "@/components/Choice";

/** Quarterly or annual, beside the title of the charts it governs. */
export function PeriodToggle({ value, onChange, label }: { value: "q" | "a"; onChange: (p: "q" | "a") => void; label: string }) {
  const { t } = useTranslation();
  return (
    <div className="w-60">
      <Choice
        label={label}
        value={value}
        onChange={onChange}
        options={[
          { value: "q", text: t("company.toggle.quarterly") },
          { value: "a", text: t("company.toggle.annual") },
        ]}
      />
    </div>
  );
}
