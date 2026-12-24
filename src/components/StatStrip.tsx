import type { ReactNode } from "react";

// The portfolio's figures as one statement: the total set large, the rest in a
// ruled row beside it, instead of a grid of identical boxes.
export function StatStrip({
  label,
  value,
  children,
  className = "",
}: {
  label: string;
  value: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`flex flex-col gap-6 border-y border-[#e0d2b8] py-6 xl:flex-row xl:items-start xl:gap-10 ${className}`}
    >
      <div className="shrink-0">
        <p className="text-sm text-slate-500">{label}</p>
        <p className="mt-1 font-display text-4xl font-bold tabular-nums tracking-tight text-slate-900 sm:text-5xl">
          {value}
        </p>
      </div>
      <div className="grid flex-1 grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 xl:flex xl:justify-end xl:gap-0">
        {children}
      </div>
    </section>
  );
}

export function StatCell({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="xl:border-l xl:border-[#e0d2b8] xl:px-5 xl:last:pr-0">
      <p className="text-xs text-slate-500" title={hint}>
        {label}
      </p>
      {children}
    </div>
  );
}

export function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "pos" | "neg";
}) {
  return (
    <StatCell label={label}>
      <p
        className={`mt-1.5 whitespace-nowrap text-lg font-semibold tabular-nums ${
          tone === "pos" ? "text-emerald-700" : tone === "neg" ? "text-rose-600" : "text-slate-900"
        }`}
      >
        {value}
      </p>
    </StatCell>
  );
}
