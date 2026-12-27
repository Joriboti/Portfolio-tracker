import { useRef, type ReactNode, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { LocaleLink } from "@/components/LocaleLink";

type Tool = { key: string; to: string };

/** The list of tools, with the brand's compass turning to the one you are on. */
export function ToolCompass({ tools, children }: { tools: readonly Tool[]; children: ReactNode }) {
  const { t } = useTranslation();
  const dial = useRef<SVGSVGElement>(null);
  const needle = useRef<SVGGElement>(null);

  function pointAt(e: SyntheticEvent<HTMLElement>) {
    if (!dial.current || !needle.current) return;
    const d = dial.current.getBoundingClientRect();
    if (d.width === 0) return; // hidden on small screens
    const row = e.currentTarget.getBoundingClientRect();
    const dx = row.left - (d.left + d.width / 2);
    const dy = row.top + row.height / 2 - (d.top + d.height / 2);
    needle.current.style.transform = `rotate(${(Math.atan2(dx, -dy) * 180) / Math.PI}deg)`;
  }

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] lg:gap-16">
      <div className="flex flex-col justify-between gap-10">
        {children}
        <svg ref={dial} viewBox="0 0 200 200" className="hidden w-full max-w-[19rem] lg:block" aria-hidden="true">
          <circle cx="100" cy="100" r="96" fill="none" stroke="#221d15" strokeWidth="5" />
          {Array.from({ length: 72 }, (_, i) => (
            <line
              key={i}
              x1="100"
              y1="11"
              x2="100"
              y2={i % 18 === 0 ? 27 : i % 6 === 0 ? 21 : 16}
              stroke="#221d15"
              strokeWidth={i % 6 === 0 ? 1.6 : 0.7}
              transform={`rotate(${i * 5} 100 100)`}
            />
          ))}
          <g ref={needle} className="compass-needle" style={{ transform: "rotate(58deg)" }}>
            <path d="M100 22 L111 100 L89 100 Z" fill="#d1550f" />
            <path d="M100 178 L111 100 L89 100 Z" fill="#221d15" />
          </g>
          <circle cx="100" cy="100" r="9" fill="#221d15" />
          <circle cx="100" cy="100" r="4" fill="#f2802a" />
        </svg>
      </div>

      <ul className="border-b border-[#d9c6a5]">
        {tools.map((tool) => (
          <li key={tool.key} className="border-t border-[#d9c6a5]">
            <LocaleLink
              to={tool.to}
              onPointerEnter={pointAt}
              onFocus={pointAt}
              className="group flex items-center gap-5 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <span className="min-w-0 flex-1 transition-transform duration-300 ease-out group-hover:translate-x-2 group-focus-visible:translate-x-2 motion-reduce:transform-none">
                <span className="block font-display text-xl font-semibold text-slate-900 transition-colors group-hover:text-brand-700 sm:text-2xl">
                  {t(`home.tools.${tool.key}.title`)}
                </span>
                <span className="mt-0.5 block text-sm leading-relaxed text-slate-600">
                  {t(`home.tools.${tool.key}.desc`)}
                </span>
              </span>
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="h-6 w-6 shrink-0 text-slate-400 transition duration-300 group-hover:translate-x-1 group-hover:text-brand-600"
              >
                <path
                  d="M4 12h15m-6-6 6 6-6 6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </LocaleLink>
          </li>
        ))}
      </ul>
    </div>
  );
}
