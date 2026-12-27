import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Count } from "@/components/Count";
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
    <section className="card grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <div className="min-w-0">
      <p className="text-slate-700">{t("fifo.intro")}</p>

      <div className="mt-4 overflow-x-auto">
        <table className="table-base max-sm:[&_td]:!px-1 max-sm:[&_th]:!px-1">
          <thead>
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
                      className="rounded-lg border border-[#e0d2b8] bg-white px-2 py-2 text-sm"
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
                      className="w-14 rounded-lg border border-[#e0d2b8] bg-white px-1.5 sm:w-24 sm:px-2 py-2 text-sm text-right"
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={op.price}
                      onChange={(e) => update(op.id, { price: e.target.value })}
                      className="w-14 rounded-lg border border-[#e0d2b8] bg-white px-1.5 sm:w-24 sm:px-2 py-2 text-sm text-right"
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
                      className="w-11 rounded-lg border border-[#e0d2b8] bg-white px-1.5 sm:w-20 sm:px-2 py-2 text-sm text-right"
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
                          c.result >= 0 ? "text-emerald-700" : "text-rose-600"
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
        <button onClick={addRow} className="btn-ghost">
          + {t("fifo.addRow")}
        </button>
        <button onClick={loadExample} className="btn-ghost">
          {t("fifo.example")}
        </button>
        <button onClick={reset} className="btn-ghost">
          {t("fifo.reset")}
        </button>
      </div>

      </div>

      <div className="flex flex-col rounded-xl bg-[#1d1510] p-5 sm:p-7">
      <LotStrip lots={lots} fmt={fmt} />

      <dl className="mt-auto grid grid-cols-2 gap-x-6 gap-y-5 pt-8">
        <Stat
          label={t("fifo.totalRealized")}
          value={<Count value={totalRealized} format={fmt} ms={400} />}
          tone={totalRealized > 0 ? "pos" : totalRealized < 0 ? "neg" : undefined}
          big
        />
        <Stat label={t("fifo.remaining")} value={<Count value={remainingShares} format={fmt} ms={400} />} />
        <Stat label={t("fifo.remainingCost")} value={<Count value={remainingCost} format={fmt} ms={400} />} />
      </dl>
      </div>
    </section>
  );
}

/** Your purchases drawn to size, oldest first, emptying as sales use them up. */
function LotStrip({ lots, fmt }: { lots: FifoLot[]; fmt: (n: number) => string }) {
  const { t } = useTranslation();
  return (
    <div>
      <p className="text-sm text-[#c9bda9]">{t("fifo.lots")}</p>
      {lots.length === 0 ? (
        <div className="mt-3 h-14 rounded border-2 border-dashed border-white/20" aria-hidden="true" />
      ) : (
        <ol className="mt-3 flex gap-1">
          {lots.map((lot, i) => (
            <li
              key={i}
              className="min-w-0 transition-[flex-grow] duration-500 ease-out motion-reduce:transition-none"
              style={{ flex: `${lot.bought} 1 0%` }}
            >
              <div className="relative h-14 overflow-hidden rounded bg-brand-500">
                <div
                  className="absolute inset-y-0 left-0 bg-[#54402f] transition-[width] duration-500 ease-out motion-reduce:transition-none"
                  style={{ width: `${(1 - lot.left / lot.bought) * 100}%` }}
                />
              </div>
              <p className="mt-1.5 truncate text-xs tabular-nums text-[#c9bda9]">
                {t("fifo.lotLeft", {
                  left: lot.left.toLocaleString(undefined, { maximumFractionDigits: 4 }),
                  bought: lot.bought.toLocaleString(undefined, { maximumFractionDigits: 4 }),
                  price: fmt(lot.price),
                })}
              </p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
  big = false,
}: {
  label: string;
  value: ReactNode;
  tone?: "pos" | "neg";
  big?: boolean;
}) {
  return (
    <div className={big ? "col-span-2" : "border-t border-white/15 pt-3"}>
      <dt className="text-sm text-[#a99e8c]">{label}</dt>
      <dd
        className={`mt-0.5 font-semibold tabular-nums ${big ? "font-display text-4xl tracking-tight sm:text-5xl" : "text-xl"} ${
          tone === "pos" ? "text-[#7fd0a3]" : tone === "neg" ? "text-[#ff9a8f]" : "text-[#f3ead9]"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
