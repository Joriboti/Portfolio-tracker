import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Position } from "@/lib/excel-parser";
import type { PriceQuote, Fundamentals } from "@/lib/api";
import type { Currency } from "@/lib/currency";
import { convert, formatMoney } from "@/lib/currency";
import { Choice } from "@/components/Choice";
import { holdingColor } from "@/lib/palette";

type Slice = { ticker: string; value: number; pct: number };

function buildRawValues(
  positions: Position[],
  quotes: Record<string, PriceQuote>,
  currency: Currency,
  fxRates: Record<string, number>,
): { ticker: string; value: number }[] {
  const raw: { ticker: string; value: number }[] = [];
  for (const p of positions) {
    const q = quotes[p.ticker];
    let value: number;
    if (q) {
      const priceInDisplay =
        q.currency && q.currency !== currency
          ? convert(q.price, q.currency as Currency, currency, fxRates)
          : q.price;
      value = priceInDisplay * p.shares;
    } else {
      value = p.totalCost;
    }
    if (value > 0) raw.push({ ticker: p.ticker, value });
  }
  raw.sort((a, b) => b.value - a.value);
  return raw;
}

function buildSlices(
  positions: Position[],
  quotes: Record<string, PriceQuote>,
  currency: Currency,
  fxRates: Record<string, number>,
): Slice[] {
  const raw = buildRawValues(positions, quotes, currency, fxRates);
  const total = raw.reduce((s, r) => s + r.value, 0);
  if (total <= 0) return [];

  const BIG_LIMIT = 16;
  let slices: Slice[];
  if (raw.length <= BIG_LIMIT) {
    slices = raw.map((r) => ({
      ticker: r.ticker,
      value: r.value,
      pct: r.value / total,
    }));
  } else {
    const top = raw.slice(0, BIG_LIMIT - 1);
    const rest = raw.slice(BIG_LIMIT - 1);
    const restValue = rest.reduce((s, r) => s + r.value, 0);
    slices = top.map((r) => ({
      ticker: r.ticker,
      value: r.value,
      pct: r.value / total,
    }));
    slices.push({ ticker: "Altres", value: restValue, pct: restValue / total });
  }
  return slices;
}

// Same allocation, grouped by the cached fundamentals sector. Positions with
// no fundamentals row (or a null sector) fall into the catch-all bucket.
function buildSectorSlices(
  positions: Position[],
  quotes: Record<string, PriceQuote>,
  currency: Currency,
  fxRates: Record<string, number>,
  fundamentals: Record<string, Fundamentals>,
  otherLabel: string,
): Slice[] {
  const raw = buildRawValues(positions, quotes, currency, fxRates);
  const bySector = new Map<string, number>();
  let total = 0;
  for (const r of raw) {
    const sector = fundamentals[r.ticker]?.sector ?? otherLabel;
    bySector.set(sector, (bySector.get(sector) ?? 0) + r.value);
    total += r.value;
  }
  if (total <= 0) return [];
  return [...bySector.entries()]
    .map(([sector, value]) => ({ ticker: sector, value, pct: value / total }))
    .sort((a, b) => b.value - a.value);
}

/** Pale pieces need dark lettering. */
function darkInk(hex: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 140;
}

function drawPie(
  canvas: HTMLCanvasElement,
  slices: Slice[],
  currency: Currency,
  title: string,
  /** How much of the turn has been drawn, 0 to 1. */
  turn = 1,
) {
  const dpr = window.devicePixelRatio || 1;
  const W = 700;
  const H = 580;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width = "100%";
  canvas.style.maxWidth = `${W}px`;
  canvas.style.aspectRatio = `${W} / ${H}`;

  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, W, H);

  // Background
  ctx.fillStyle = "#fffdf8";
  ctx.fillRect(0, 0, W, H);

  // Title
  ctx.fillStyle = "#221d15";
  ctx.font = "bold 18px Archivo, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(title, W / 2, 32);

  const cx = 200;
  const cy = 300;
  const radius = 160;

  let angle = -Math.PI / 2;
  for (let i = 0; i < slices.length; i++) {
    const s = slices[i];
    const sweep = s.pct * Math.PI * 2 * turn;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, angle, angle + sweep);
    ctx.closePath();
    ctx.fillStyle = holdingColor(i);
    ctx.fill();
    ctx.strokeStyle = "#fffdf8";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Label on slice if big enough
    if (s.pct > 0.04 && turn === 1) {
      const mid = angle + sweep / 2;
      const lx = cx + Math.cos(mid) * radius * 0.65;
      const ly = cy + Math.sin(mid) * radius * 0.65;
      ctx.fillStyle = darkInk(holdingColor(i)) ? "#221d15" : "#ffffff";
      ctx.font = "bold 11px Archivo, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${(s.pct * 100).toFixed(1)}%`, lx, ly);
    }

    angle += sweep;
  }

  // Legend
  const legendX = 420;
  const legendY = 60;
  const lineH = 28;

  ctx.textBaseline = "middle";
  for (let i = 0; i < slices.length; i++) {
    const s = slices[i];
    const y = legendY + i * lineH;

    ctx.fillStyle = holdingColor(i);
    ctx.beginPath();
    ctx.arc(legendX, y, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#332d22";
    ctx.font = "bold 13px Archivo, system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(s.ticker, legendX + 16, y);

    ctx.fillStyle = "#655c4e";
    ctx.font = "12px Archivo, system-ui, sans-serif";
    ctx.textAlign = "right";
    const valStr = `${formatMoney(s.value, currency)}  (${(s.pct * 100).toFixed(1)}%)`;
    ctx.fillText(valStr, W - 20, y);
  }

  // Total
  const totalY = legendY + slices.length * lineH + 12;
  const total = slices.reduce((s, r) => s + r.value, 0);
  ctx.fillStyle = "#221d15";
  ctx.font = "bold 14px Archivo, system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("Total", legendX + 16, totalY);
  ctx.textAlign = "right";
  ctx.fillText(formatMoney(total, currency), W - 20, totalY);
}

export function PieChartModal({
  positions,
  quotes,
  currency,
  fxRates,
  fundamentals,
  onClose,
}: {
  positions: Position[];
  quotes: Record<string, PriceQuote>;
  currency: Currency;
  fxRates: Record<string, number>;
  fundamentals?: Record<string, Fundamentals>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<"tickers" | "sectors">("tickers");
  const tickerSlices = buildSlices(positions, quotes, currency, fxRates);
  const hasSectors =
    fundamentals != null &&
    Object.values(fundamentals).some((f) => f.sector != null);
  const slices =
    mode === "sectors" && fundamentals
      ? buildSectorSlices(
          positions,
          quotes,
          currency,
          fxRates,
          fundamentals,
          t("dashboard.pieOther"),
        )
      : tickerSlices;

  // Turns open when it appears and when the grouping changes, not on every
  // price that arrives.
  const drawn = useRef<string | null>(null);
  const drawing = JSON.stringify([slices, currency, mode]);
  useEffect(() => {
    const canvas = canvasRef.current;
    const [pieces, money, grouping] = JSON.parse(drawing) as [Slice[], Currency, typeof mode];
    if (!canvas || pieces.length === 0) return;
    const title = t(grouping === "sectors" ? "dashboard.pieSectorTitle" : "dashboard.pieTitle");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still || drawn.current === grouping) return drawPie(canvas, pieces, money, title);
    drawn.current = grouping;
    let frame = 0;
    let start: number | null = null;
    const step = (now: number) => {
      start ??= now;
      const p = Math.min(1, (now - start) / 700);
      drawPie(canvas, pieces, money, title, p < 1 ? 1 - Math.pow(1 - p, 3) : 1);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [drawing, t]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleDownload = useCallback(() => {
    if (!canvasRef.current) return;
    const link = document.createElement("a");
    link.download = "portfolio-chart.png";
    link.href = canvasRef.current.toDataURL("image/png");
    link.click();
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1d1510]/70"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="unfold relative mx-4 w-full max-w-[780px] rounded-xl bg-[#fffdf8] p-5 shadow-2xl sm:p-7">
        <button
          onClick={onClose}
          className="absolute top-3 right-4 text-slate-400 hover:text-slate-700 text-2xl leading-none"
        >
          &times;
        </button>

        {hasSectors && (
          <div className="mx-auto mb-3 max-w-xs">
            <Choice
              label={t("dashboard.pieButton")}
              value={mode}
              onChange={setMode}
              options={[
                { value: "tickers", text: t("dashboard.pieByTicker") },
                { value: "sectors", text: t("dashboard.pieBySector") },
              ]}
            />
          </div>
        )}
        {slices.length > 0 ? (
          <>
            <canvas ref={canvasRef} className="mx-auto block" />
            <div className="flex justify-center mt-4">
              <button
                onClick={handleDownload}
                className="btn-ghost text-sm px-4 py-2 flex items-center gap-2"
              >
                <span>&#8681;</span> {t("dashboard.pieDownload")}
              </button>
            </div>
          </>
        ) : (
          <p className="text-center text-slate-500 py-12">
            {t("dashboard.pieEmpty")}
          </p>
        )}
      </div>
    </div>
  );
}
