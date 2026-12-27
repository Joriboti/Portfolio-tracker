/**
 * A bar drawn from a centre line: right and orange for a gain, left and red for
 * a loss. `ratio` runs from -1 to 1. When nothing in the set is negative the
 * line sits at the left edge and gains get the whole width.
 */
export function MeterBar({ ratio, twoSided, on = true }: { ratio: number; twoSided: boolean; on?: boolean }) {
  const size = on ? Math.min(1, Math.abs(ratio)) * (twoSided ? 50 : 100) : 0;
  return (
    <span aria-hidden="true" className="relative block h-2.5 min-w-16 overflow-hidden rounded-sm bg-[#f1e8d8]">
      <span
        className={`absolute inset-y-0 transition-[width] duration-700 ease-out motion-reduce:transition-none ${
          ratio < 0 ? "bg-rose-600" : "bg-brand-500"
        }`}
        style={{
          width: `${size}%`,
          ...(ratio < 0 ? { right: twoSided ? "50%" : 0 } : { left: twoSided ? "50%" : 0 }),
        }}
      />
      {twoSided && <span className="absolute inset-y-0 left-1/2 w-px bg-slate-500" />}
    </span>
  );
}
