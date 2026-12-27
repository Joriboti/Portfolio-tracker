/** A row of options where one is on, or none (`value` null) when the figures are the reader's own. */
export function Choice<T extends string>({
  options,
  value,
  onChange,
  label,
  dark = false,
}: {
  options: { value: T; text: string }[];
  value: T | null;
  onChange: (v: T) => void;
  label: string;
  dark?: boolean;
}) {
  const index = options.findIndex((o) => o.value === value);
  return (
    <div
      role="group"
      aria-label={label}
      className={`relative grid rounded-lg p-1 ${dark ? "bg-white/10" : "bg-[#e9ddc8]"}`}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {index >= 0 && <span
        aria-hidden="true"
        className={`absolute inset-y-1 left-1 rounded-md transition-transform duration-300 ease-[cubic-bezier(0.3,1.2,0.5,1)] motion-reduce:transition-none ${
          dark ? "bg-[#f3ead9]" : "bg-slate-900"
        }`}
        style={{
          width: `calc((100% - 0.5rem) / ${options.length})`,
          transform: `translateX(${index * 100}%)`,
        }}
      />}
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`relative min-h-10 rounded-md px-2 py-1.5 text-sm font-medium leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
            o.value === value
              ? dark
                ? "text-slate-900"
                : "text-[#f7f1e7]"
              : dark
                ? "text-[#c9bda9] hover:text-white"
                : "text-slate-600 hover:text-slate-900"
          }`}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}
