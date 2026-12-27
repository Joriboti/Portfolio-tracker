import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTween } from "@/hooks/useMotion";

/** A figure that counts its way to each new value. */
export function Count({ value, format, ms = 700 }: { value: number; format: (v: number) => string; ms?: number }) {
  const [shown] = useTween([value], ms);
  return <>{format(shown)}</>;
}

/**
 * Lights up for a moment, green or red, when `value` moves: how a refreshed
 * price says which way it went. `context` is whatever else changes the figure
 * without the market moving (the display currency), and stays quiet.
 */
export function Tick({ value, context, children }: { value: number | null; context: string; children: ReactNode }) {
  const last = useRef({ value, context });
  const [move, setMove] = useState<{ up: boolean; n: number } | null>(null);
  useEffect(() => {
    const prev = last.current;
    last.current = { value, context };
    if (value == null || prev.value == null || prev.context !== context || prev.value === value) return;
    const up = value > prev.value;
    setMove((m) => ({ up, n: (m?.n ?? 0) + 1 }));
  }, [value, context]);
  return (
    <span key={move?.n ?? 0} className={move ? (move.up ? "tick-up" : "tick-down") : undefined}>
      {children}
    </span>
  );
}
