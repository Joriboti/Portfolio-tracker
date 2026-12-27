import type { CSSProperties } from "react";

/** A labelled range input with its value set beside the label. */
export function Slider({
  label,
  display,
  value,
  min,
  max,
  step = 1,
  onChange,
  dark = false,
}: {
  label: string;
  /** The value as the reader should see (and hear) it. */
  display: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  dark?: boolean;
}) {
  const filled = ((value - min) / (max - min)) * 100;
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-4 text-sm">
        <span className={dark ? "text-[#c9bda9]" : "text-slate-600"}>{label}</span>
        <span className={`font-semibold tabular-nums ${dark ? "text-[#f3ead9]" : "text-slate-900"}`}>
          {display}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={display}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`slider ${dark ? "slider-dark" : ""}`}
        style={{ "--filled": `${filled}%` } as CSSProperties}
      />
    </label>
  );
}
