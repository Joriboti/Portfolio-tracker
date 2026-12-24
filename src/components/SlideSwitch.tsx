// A small lever: round stops in a groove, with a disc that slides to the one
// that is on. Used for the currency and the language.
export function SlideSwitch<T extends string>({
  options,
  value,
  onChange,
  label,
  dark = false,
}: {
  options: { value: T; text: string; name: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  /** On the dark landing. */
  dark?: boolean;
}) {
  const index = options.findIndex((o) => o.value === value);
  return (
    <div
      role="group"
      aria-label={label}
      className={`relative inline-flex shrink-0 rounded-full p-[3px] ${
        dark ? "bg-white/10" : "bg-[#e9ddc8]"
      }`}
    >
      {index >= 0 && (
        <span
          aria-hidden="true"
          className={`absolute left-[3px] top-[3px] h-8 w-8 rounded-full transition-transform duration-300 ease-[cubic-bezier(0.3,1.3,0.5,1)] motion-reduce:transition-none ${
            dark ? "bg-[#f3ead9]" : "bg-slate-900"
          }`}
          style={{ transform: `translateX(${index * 100}%)` }}
        />
      )}
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            aria-label={o.name}
            title={o.name}
            onClick={() => onChange(o.value)}
            className={`relative h-8 w-8 rounded-full text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
              on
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
        );
      })}
    </div>
  );
}
