import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { matchFifo, readOps, type FifoLot } from "@/lib/fifo-calc";

type OpType = "buy" | "sell";

interface Op {
  id: number;
  type: OpType;
  shares: string;
  price: string;
  fee: string;
}

let nextId = 1;
function makeOp(type: OpType, shares = "", price = ""): Op {
  return { id: nextId++, type, shares, price, fee: "" };
}

/**
 * Small FIFO realized-P&L helper. The user enters buys and sells in
 * chronological order (top to bottom); for each sell we consume the earliest
 * open lots first and compute the realized result — exactly the value that goes
 * in the Excel "Resultat" column. Also reports the leftover position and its
 * average cost so a partially-closed holding is easy to carry forward.
 */
export function FifoCalculator() {
  const { t } = useTranslation();
  const [ops, setOps] = useState<Op[]>(() => {
    // The home page's demo hands over the trades you were playing with.
    const given = readOps(new URLSearchParams(window.location.search).get("ops"));
    return given.length > 0
      ? given.map((o) => makeOp(o.type, o.shares, o.price))
      : [makeOp("buy"), makeOp("sell")];
  });

  const { rows, lots, remainingShares, remainingCost, totalRealized } = useMemo(() => matchFifo(ops), [ops]);

  function update(id: number, patch: Partial<Op>) {
    setOps((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  }
  function addRow() {
    setOps((prev) => [...prev, makeOp("buy")]);
  }
  function removeRow(id: number) {
    setOps((prev) => prev.filter((o) => o.id !== id));
  }
  // Same trades as the worked example on the English landing page.
  function loadExample() {
    setOps([makeOp("buy", "10", "100"), makeOp("buy", "10", "150"), makeOp("sell", "15", "200")]);
  }
  function reset() {
    setOps([makeOp("buy"), makeOp("sell")]);
  }

  const fmt = (n: number) =>
    n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <section className="card">
      <p className="text-sm text-slate-600">{t("fifo.intro")}</p>

      <div className="mt-4 overflow-x-auto">
        <table className="table-base max-sm:[&_td]:!px-1 max-sm:[&_th]:!px-1">
          <thead className="bg-slate-50">
            <tr>
              <th className="text-left">{t("fifo.opType")}</th>
              <th className="text-left">{t("fifo.shares")}</th>
              <th className="text-left">{t("fifo.price")}</th>
              <th className="text-left">{t("fifo.fee")}</th>
              <th className="text-right">{t("fifo.result")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {ops.map((op, i) => {
              const c = rows[i];
              return (
                <tr key={op.id}>
                  <td>
                    <select
                      value={op.type}
                      onChange={(e) =>
                        update(op.id, { type: e.target.value as OpType })
                      }
                      className="rounded-md border border-slate-200 px-2 py-1 text-sm bg-white"
                    >
                      <option value="buy">{t("fifo.buy")}</option>
                      <option value="sell">{t("fifo.sell")}</option>
                    </select>
                  </td>
                  <td>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={op.shares}
                      onChange={(e) => update(op.id, { shares: e.target.value })}
                      className="w-14 rounded-md border border-slate-200 px-1.5 sm:w-24 sm:px-2 py-1 text-sm text-right"
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={op.price}
                      onChange={(e) => update(op.id, { price: e.target.value })}
                      className="w-14 rounded-md border border-slate-200 px-1.5 sm:w-24 sm:px-2 py-1 text-sm text-right"
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={op.fee}
                      placeholder="0"
                      aria-label={t("fifo.fee")}
                      onChange={(e) => update(op.id, { fee: e.target.value })}
                      className="w-11 rounded-md border border-slate-200 px-1.5 sm:w-20 sm:px-2 py-1 text-sm text-right"
                    />
                  </td>
                  <td className="text-right tabular-nums">
                    {op.type === "sell" && c?.oversold ? (
                      <span className="text-rose-600 text-xs">
                        {t("fifo.oversold")}
                      </span>
                    ) : c?.result != null ? (
                      <span
                        className={
                          c.result >= 0 ? "text-emerald-600" : "text-rose-600"
                        }
                      >
                        {fmt(c.result)}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="text-right">
                    <button
                      onClick={() => removeRow(op.id)}
                      className="text-slate-400 hover:text-rose-600 text-sm px-1"
                      aria-label={t("fifo.remove")}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap gap-3">
        <button onClick={addRow} className="btn-ghost text-xs px-3 py-1.5">
          + {t("fifo.addRow")}
        </button>
        <button onClick={loadExample} className="btn-ghost text-xs px-3 py-1.5">
          {t("fifo.example")}
        </button>
        <button onClick={reset} className="btn-ghost text-xs px-3 py-1.5">
          {t("fifo.reset")}
        </button>
      </div>

      {lots.length > 0 && <LotStrip lots={lots} fmt={fmt} />}

      <dl className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label={t("fifo.remaining")} value={fmt(remainingShares)} />
        <Stat label={t("fifo.remainingCost")} value={fmt(remainingCost)} />
        <Stat
          label={t("fifo.totalRealized")}
          value={fmt(totalRealized)}
          tone={totalRealized >= 0 ? "pos" : "neg"}
        />
      </dl>
    </section>
  );
}

/** Your purchases drawn to size, oldest first, emptying as sales use them up. */
function LotStrip({ lots, fmt }: { lots: FifoLot[]; fmt: (n: number) => string }) {
  const { t } = useTranslation();
  return (
    <div className="mt-5">
      <p className="text-sm text-slate-600">{t("fifo.lots")}</p>
      <ol className="mt-2 flex gap-1">
        {lots.map((lot, i) => (
          <li key={i} className="min-w-0" style={{ flex: `${lot.bought} 1 0%` }}>
            <div className="relative h-9 overflow-hidden rounded bg-brand-500">
              <div
                className="absolute inset-y-0 left-0 bg-slate-800 transition-[width] duration-500 ease-out motion-reduce:transition-none"
                style={{ width: `${(1 - lot.left / lot.bought) * 100}%` }}
              />
            </div>
            <p className="mt-1 truncate text-xs tabular-nums text-slate-600">
              {t("fifo.lotLeft", {
                left: lot.left.toLocaleString(undefined, { maximumFractionDigits: 4 }),
                bought: lot.bought.toLocaleString(undefined, { maximumFractionDigits: 4 }),
                price: fmt(lot.price),
              })}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "pos" | "neg";
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd
        className={`mt-0.5 text-lg font-semibold tabular-nums ${
          tone === "pos"
            ? "text-emerald-600"
            : tone === "neg"
              ? "text-rose-600"
              : "text-slate-900"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
