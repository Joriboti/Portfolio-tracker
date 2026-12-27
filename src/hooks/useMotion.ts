import { useEffect, useRef, useState, type RefObject } from "react";

// The site's movement, in two hooks. Both stand still for a reader who asked
// their system for less motion, and both start from the finished state, so the
// prerendered page (and a browser without JavaScript) shows real figures.

function prefersStill(): boolean {
  return (
    typeof window === "undefined" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3);

/** `target`, but arriving there over `ms` whenever it changes. */
export function useTween(target: number[], ms = 450): number[] {
  const [shown, setShown] = useState(target);
  const current = useRef(target);
  const key = target.join(",");

  useEffect(() => {
    const to = key.split(",").map(Number);
    const from = current.current;
    const place = (v: number[]) => {
      current.current = v;
      setShown(v);
    };
    if (from.join(",") === key) return;
    if (prefersStill() || from.length !== to.length) return place(to);
    let frame = 0;
    let start: number | null = null;
    const step = (now: number) => {
      start ??= now;
      const t = Math.min(1, (now - start) / ms);
      place(t < 1 ? to.map((v, i) => from[i] + (v - from[i]) * ease(t)) : to);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [key, ms]);

  return shown;
}

/**
 * False only while the element is waiting below the fold; true once it has been
 * seen, and true from the start for anything already on screen.
 */
export function useArrived(ref: RefObject<Element | null>): boolean {
  const [arrived, setArrived] = useState(true);
  useEffect(() => {
    const el = ref.current;
    // navigator.webdriver: the prerenderer never scrolls, so it must get the
    // finished state.
    if (!el || prefersStill() || navigator.webdriver) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        const seen = entry.isIntersecting || entry.boundingClientRect.top < 0;
        setArrived(seen);
        if (seen) io.disconnect();
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return arrived;
}
