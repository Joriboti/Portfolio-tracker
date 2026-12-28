import { useState } from "react";
import { useTranslation } from "react-i18next";
import { downloadBlob } from "@/lib/download";
import type { ReportDoc } from "@/lib/tax/report-doc";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Each writer loads when it is asked for: the Excel one is large.
const FORMATS = [
  {
    label: "Excel",
    ext: "xlsx",
    make: async (doc: ReportDoc) => toBlob((await import("@/lib/tax/export-xlsx")).reportToXlsx(doc), XLSX),
  },
  { label: "PDF", ext: "pdf", make: async (doc: ReportDoc) => (await import("@/lib/tax/export-pdf")).reportToPdf(doc).toBlob() },
  {
    label: "Word",
    ext: "docx",
    make: async (doc: ReportDoc) => toBlob((await import("@/lib/tax/export-docx")).reportToDocx(doc), DOCX),
  },
];

const toBlob = (bytes: Uint8Array, type: string) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type });

export function ReportDownloads({ doc, className = "" }: { doc: ReportDoc; className?: string }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  async function save(f: (typeof FORMATS)[number]) {
    setBusy(f.ext);
    setFailed(false);
    try {
      downloadBlob(await f.make(doc), `${doc.filename}.${f.ext}`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={className}>
      <div className="flex flex-wrap gap-3">
        {FORMATS.map((f) => (
          <button
            key={f.ext}
            type="button"
            disabled={busy != null}
            onClick={() => void save(f)}
            className="btn-primary min-w-28 px-5 py-2.5"
          >
            {f.label}
          </button>
        ))}
      </div>
      {failed && (
        <p role="alert" className="mt-3 text-sm text-rose-700">
          {t("annualReport.download.error")}
        </p>
      )}
    </div>
  );
}
