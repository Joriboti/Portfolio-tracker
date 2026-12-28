import { useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ChartModal } from "@/components/ChartModal";

/** A chart that came as a picture: pressing it shows it as large as fits. */
export function ZoomImage({
  src,
  alt,
  className,
  imgClassName,
  onError,
}: {
  src: string;
  alt: string;
  className?: string;
  imgClassName?: string;
  /** Notion's picture links run out after an hour or so. */
  onError: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const label = t("company.expandChart");
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={alt ? `${label}: ${alt}` : label}
        title={label}
        className={`block w-full cursor-zoom-in overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors hover:border-brand-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${className ?? ""}`}
      >
        <img src={src} alt={alt} loading="lazy" onError={onError} className={imgClassName} />
      </button>
      {/* On the body: a card that moves on scroll would hold the overlay inside it. */}
      {open &&
        createPortal(
          <ChartModal wide onClose={() => setOpen(false)}>
            <img src={src} alt={alt} className="max-h-[85vh] w-full rounded-xl bg-white object-contain p-2" />
          </ChartModal>,
          document.body,
        )}
    </>
  );
}
