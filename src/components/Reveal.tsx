import { useRef, type CSSProperties, type ReactNode } from "react";
import { useArrived } from "@/hooks/useMotion";

/** Lines of an SVG chart, drawn from left to right when they come into view. */
export function Reveal({ children }: { children: ReactNode }) {
  const root = useRef<SVGGElement>(null);
  const arrived = useArrived(root);
  return (
    <g ref={root} className="chart-reveal" data-in={arrived || undefined}>
      {children}
    </g>
  );
}

/** Bars of an SVG chart, standing up from the zero line at `base`. */
export function Rise({ base, children }: { base: number; children: ReactNode }) {
  const root = useRef<SVGGElement>(null);
  const arrived = useArrived(root);
  return (
    <g ref={root} className="chart-rise" data-in={arrived || undefined} style={{ "--base": `${base}px` } as CSSProperties}>
      {children}
    </g>
  );
}
