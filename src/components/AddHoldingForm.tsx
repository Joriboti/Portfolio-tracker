import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  searchTickers,
  addHolding,
  refreshPrices,
  refreshHistoricalPrices,
  type TickerSearchResult,
} from "@/lib/api";
import { SUPPORTED_CURRENCIES, type Currency } from "@/lib/currency";
import { manualTransaction } from "@/lib/manual-holding";
import { BOOK_CURRENCY } from "@/lib/money";
import { useDisplayCurrency } from "@/lib/preferences";
import { addTrialHolding, TRIAL_MAX_POSITIONS } from "@/lib/trial";
import { CompanyLogo } from "@/components/CompanyLogo";

// Manual "Add holding" form: search a ticker (Yahoo autocomplete), enter shares,
// average price paid (and its currency) and the buy date, and append it to the portfolio without
// touching the rest (portfolio-import append mode). Complements the Excel
// upload for anyone who'd rather add positions one by one.
export function AddHoldingForm({
  userId,
  onAdded,
}: {
  userId: string;
  onAdded?: (ticker: string) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<TickerSearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<TickerSearchResult | null>(null);
  const [shares, setShares] = useState("");
  const [avgPrice, setAvgPrice] = useState("");
  const [buyDate, setBuyDate] = useState("");
  // The price is read in the display currency, like an imported file that does
  // not say, until the user picks another one here.
  const { currency: displayCurrency } = useDisplayCurrency();
  const [pickedCurrency, setPickedCurrency] = useState<Currency | null>(null);
  const currency = pickedCurrency ?? displayCurrency;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  // Debounced ticker search — only while the user is still choosing (no
  // selection yet, query long enough).
  useEffect(() => {
    if (selected || query.trim().length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const id = setTimeout(() => {
      searchTickers(query)
        .then((r) => {
          if (!cancelled) {
            setResults(r);
            setOpen(true);
          }
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [query, selected]);

  // Close the dropdown on outside click.
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  function pick(r: TickerSearchResult) {
    setSelected(r);
    setQuery(r.symbol);
    setOpen(false);
  }

  function reset() {
    setSelected(null);
    setQuery("");
    setShares("");
    setAvgPrice("");
    setBuyDate("");
  }

  async function submit() {
    setError(null);
    setDone(null);
    const sh = Number(shares);
    const px = Number(avgPrice);
    if (!selected) {
      setError(t("addHolding.errorTicker"));
      return;
    }
    if (!Number.isFinite(sh) || sh <= 0) {
      setError(t("addHolding.errorShares"));
      return;
    }
    if (!Number.isFinite(px) || px <= 0) {
      setError(t("addHolding.errorPrice"));
      return;
    }
    const txn = manualTransaction({
      ticker: selected.symbol,
      shares: sh,
      price: px,
      currency,
      buyDate,
    });
    // No account (no userId): stored in this browser, no API. Capped at
    // TRIAL_MAX_POSITIONS open positions — the cap prompts sign-up.
    if (!userId) {
      if (!addTrialHolding(txn)) {
        setError(t("trial.capPositions", { max: TRIAL_MAX_POSITIONS }));
        return;
      }
      setDone(t("addHolding.added", { ticker: txn.ticker }));
      reset();
      onAdded?.(txn.ticker);
      return;
    }
    setBusy(true);
    try {
      await addHolding(userId, txn);
      // Pull price + weekly history for the new ticker so the dashboard value
      // views are correct immediately. Tolerant of failure — the crons catch up.
      try {
        await refreshPrices(userId);
      } catch {
        /* cron will catch up */
      }
      try {
        await refreshHistoricalPrices(userId);
      } catch {
        /* cron will catch up */
      }
      setDone(t("addHolding.added", { ticker: txn.ticker }));
      reset();
      onAdded?.(txn.ticker);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2 className="section-title">{t("addHolding.title")}</h2>
      <p className="mt-1 text-sm text-slate-600">{t("addHolding.subtitle")}</p>

      <div className="mt-6 grid grid-cols-2 items-end gap-x-4 gap-y-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,0.7fr)_minmax(0,1.3fr)_minmax(0,1fr)_auto]">
        {/* Ticker search */}
        <div ref={boxRef} className="relative col-span-2 lg:col-span-1">
          <label className="mb-1.5 block text-sm text-slate-600">
            {t("addHolding.ticker")}
          </label>
          <div className="flex items-center gap-2">
            {selected && <CompanyLogo ticker={selected.symbol} size={28} />}
            <input
              className="field h-12 min-w-0 flex-1"
              placeholder={t("addHolding.searchPlaceholder")}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (selected) setSelected(null);
              }}
              onFocus={() => results.length > 0 && setOpen(true)}
            />
          </div>
          {open && results.length > 0 && (
            <ul className="absolute z-20 mt-1 max-h-64 w-full min-w-72 overflow-auto rounded-lg border border-[#e0d2b8] bg-[#fffdf8] shadow-lg">
              {results.map((r) => (
                <li key={`${r.symbol}-${r.exchange}`}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[#faf3e6]"
                    onClick={() => pick(r)}
                  >
                    <CompanyLogo ticker={r.symbol} size={22} />
                    <span className="font-medium text-slate-800">{r.symbol}</span>
                    <span className="truncate text-xs text-slate-500">{r.name}</span>
                    {r.exchange && (
                      <span className="ml-auto shrink-0 text-xs text-slate-500">
                        {r.exchange}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Shares */}
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="text-sm text-slate-600">
            {t("addHolding.shares")}
          </span>
          <input
            type="number"
            step="any"
            min="0"
            className="field h-12 w-full text-right"
            value={shares}
            onChange={(e) => setShares(e.target.value)}
          />
        </label>

        {/* Avg price, in the currency picked next to it */}
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="add-holding-price" className="text-sm text-slate-600">
            {t("addHolding.avgPrice")}
          </label>
          <div className="flex gap-1">
            <input
              id="add-holding-price"
              type="number"
              step="any"
              min="0"
              className="field h-12 w-full min-w-0 text-right"
              value={avgPrice}
              onChange={(e) => setAvgPrice(e.target.value)}
            />
            <select
              aria-label={t("addHolding.currency")}
              className="field h-12 shrink-0 px-2"
              value={currency}
              onChange={(e) => setPickedCurrency(e.target.value as Currency)}
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Buy date */}
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="text-sm text-slate-600">
            {t("addHolding.buyDate")}
          </span>
          <input
            type="date"
            className="field h-12 w-full"
            value={buyDate}
            onChange={(e) => setBuyDate(e.target.value)}
          />
        </label>

        <button onClick={submit} disabled={busy} className="btn-primary h-12 px-6 max-lg:col-span-2">
          {busy ? t("common.loading") : t("addHolding.add")}
        </button>
      </div>

      {currency !== BOOK_CURRENCY && (
        <p className="mt-3 text-xs text-slate-500">
          {t("addHolding.currencyNote", { currency })}
        </p>
      )}

      {error && <p role="alert" className="mt-4 text-sm text-rose-700">{error}</p>}
      {done && <p role="status" className="mt-4 text-sm text-emerald-700">{done}</p>}
    </section>
  );
}
