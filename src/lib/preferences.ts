import { useSyncExternalStore } from "react";
import type { Currency } from "./currency";

const STORAGE_KEY = "pt:displayCurrency";
const VALID: readonly Currency[] = ["EUR", "USD", "GBP", "CHF"];

// One display currency for the whole app, shared by every component that
// reads it: the header switcher, the calculators, the dashboard and /account
// all see a change at once (it used to be per-component state, so a picker in
// one place didn't move the others).
//
// With no saved choice, English-speaking visitors on English pages start in
// USD and everyone else in EUR, so an American reader lands on dollars.
function initialCurrency(): Currency {
  if (typeof window === "undefined") return "EUR";
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved && (VALID as readonly string[]).includes(saved)) return saved as Currency;
  // Catalan/Spanish pages live under /ca and /es; English is the bare URL.
  const path = window.location.pathname;
  if (/^\/(ca|es)(\/|$)/.test(path)) return "EUR";
  const lang = (window.navigator.language ?? "").toLowerCase();
  return lang.startsWith("en") ? "USD" : "EUR";
}

let current: Currency | null = null;
const listeners = new Set<() => void>();

function getSnapshot(): Currency {
  if (current == null) current = initialCurrency();
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setDisplayCurrency(c: Currency): void {
  current = c;
  try {
    window.localStorage.setItem(STORAGE_KEY, c);
  } catch {
    /* private mode: the choice still holds for this visit */
  }
  listeners.forEach((l) => l());
}

export function useDisplayCurrency(): {
  currency: Currency;
  setCurrency: (c: Currency) => void;
} {
  const currency = useSyncExternalStore(subscribe, getSnapshot, () => "EUR" as Currency);
  return { currency, setCurrency: setDisplayCurrency };
}
