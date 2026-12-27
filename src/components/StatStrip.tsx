import type { ReactNode } from "react";

// The portfolio's figures as one statement, on the dark band: the total set
// large, the rest in a ruled row under it.
export function StatStrip({
  label,
  value,
  children,
  className = "",
}: {
  label: string;
  value: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className}>
      <p className="text-[#c9bda9]">{label}</p>
      <p className="mt-1 font-display text-[2.6rem] font-semibold leading-none tabular-nums tracking-tight text-[#f3ead9] sm:text-7xl">
        {value}
      </p>
      <div className="mt-8 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-white/15 pt-5 sm:grid-cols-3 lg:flex lg:gap-0">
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
    <div className="lg:flex-1 lg:border-l lg:border-white/15 lg:px-5 lg:first:border-l-0 lg:first:pl-0 lg:last:pr-0">
      <p className="text-sm text-[#a99e8c]" title={hint}>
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
  value: ReactNode;
  tone?: "pos" | "neg";
}) {
  return (
    <StatCell label={label}>
      <p
        className={`mt-1 whitespace-nowrap text-lg font-semibold tabular-nums ${
          tone === "pos" ? "text-[#7fd0a3]" : tone === "neg" ? "text-[#ff9a8f]" : "text-[#f3ead9]"
        }`}
      >
        {value}
      </p>
    </StatCell>
  );
}
