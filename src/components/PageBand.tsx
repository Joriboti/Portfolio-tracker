import type { ReactNode } from "react";

/**
 * The dark opening of every page, continuing the header: what the page is, set
 * large, and beside or below it whatever the reader can do first.
 *
 * With `overlap`, the content that follows (a <BandCard>) is pulled up over the
 * band's lower edge.
 */
export function PageBand({
  title,
  lead,
  aside,
  children,
  overlap = false,
}: {
  title: ReactNode;
  lead?: ReactNode;
  /** Sits to the right of the title from lg up, under it before that. */
  aside?: ReactNode;
  children?: ReactNode;
  overlap?: boolean;
}) {
  return (
    <section className="bg-[#1d1510] print:bg-transparent">
      <div className={`mx-auto max-w-6xl px-4 pt-10 sm:pt-12 ${overlap ? "pb-28 print:pb-4" : "pb-10 sm:pb-12"}`}>
        <div className={aside ? "grid gap-x-16 gap-y-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-end" : ""}>
          <div>
            <h1 className="max-w-4xl text-balance font-display text-4xl font-semibold leading-[1.05] tracking-tight text-[#f3ead9] sm:text-5xl print:text-slate-900">
              {title}
            </h1>
            {lead && (
              <div className="mt-4 max-w-2xl space-y-2 leading-relaxed text-[#c9bda9] print:text-slate-700">{lead}</div>
            )}
          </div>
          {aside && <div>{aside}</div>}
        </div>
        {children}
      </div>
    </section>
  );
}

/** What follows a band: the page's own width, on paper. */
export function PageBody({
  children,
  overlap = false,
  className = "",
}: {
  children: ReactNode;
  overlap?: boolean;
  className?: string;
}) {
  return (
    <div className={`mx-auto max-w-6xl px-4 pb-16 ${overlap ? "relative -mt-16 print:mt-0" : "pt-10"} ${className}`}>
      {children}
    </div>
  );
}
