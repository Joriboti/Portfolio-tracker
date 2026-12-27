import { useNavigate } from "react-router-dom";
import { PageBand, PageBody } from "@/components/PageBand";
import { LocaleLink } from "@/components/LocaleLink";
import { useTranslation } from "react-i18next";
import { useSeo } from "@/lib/seo";

const STORAGE_KEY = "pt:disclaimerAccepted";

export function hasAcceptedDisclaimer(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(STORAGE_KEY) === "1";
}

export function acceptDisclaimer() {
  window.localStorage.setItem(STORAGE_KEY, "1");
}

export function DisclaimerPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  useSeo({
    title: t("seo.disclaimerTitle"),
    description: t("seo.disclaimerDesc"),
  });

  function accept() {
    acceptDisclaimer();
    navigate("/upload");
  }

  return (
    <>
      <PageBand title={t("disclaimer.title")} lead={<p>{t("disclaimer.important")}</p>} />
      <PageBody>
        <div className="max-w-2xl space-y-4 leading-relaxed text-slate-700">
          <p>{t("disclaimer.p1")}</p>
          <p>
            {t("disclaimer.p2")}{" "}
            <LocaleLink to="/upload" className="arrow-link text-brand-700">
              {t("nav.howTo")}
            </LocaleLink>
          </p>
          <p>{t("disclaimer.p3")}</p>
        </div>
        <div className="mt-8 flex flex-wrap gap-3">
          <button onClick={accept} className="btn-primary px-6 py-3 text-base">
            {t("disclaimer.ack")}
          </button>
          <LocaleLink to="/" className="btn-ghost px-6 py-3 text-base">
            {t("nav.home")}
          </LocaleLink>
        </div>
      </PageBody>
    </>
  );
}
