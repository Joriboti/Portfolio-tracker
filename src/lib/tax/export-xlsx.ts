import * as XLSX from "xlsx";
import type { Cell, ReportDoc } from "./report-doc";

const SYMBOL: Record<string, string> = { EUR: "€", USD: "$", GBP: "£" };

function toCell(c: Cell): XLSX.CellObject {
  if (typeof c === "string") return { t: "s", v: c };
  if ("money" in c)
    return { t: "n", v: Math.round(c.money * 100) / 100, z: `#,##0.00 "${SYMBOL[c.currency] ?? c.currency}"` };
  if ("number" in c) return { t: "n", v: c.number, z: "#,##0.######" };
  if (c.yearOnly) return { t: "n", v: Number(c.date.slice(0, 4)), z: "0" };
  return { t: "n", v: Date.parse(`${c.date}T00:00:00Z`) / 86400000 + 25569, z: "yyyy-mm-dd" };
}

/** One sheet per table and one with the notes. Amounts and dates stay numbers. */
export function reportToXlsx(doc: ReportDoc): Uint8Array {
  const wb = XLSX.utils.book_new();
  const head = [doc.title, ...(doc.sample ? [doc.sample] : [])];
  for (const table of doc.tables) {
    const rows = [
      ...head.map((h) => [toCell(h)]),
      [],
      table.columns.map((c) => toCell(c.label)),
      ...[...table.rows, ...(table.total ? [table.total] : [])].map((r) => r.map(toCell)),
    ];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet["!cols"] = table.columns.map((_, i) => ({ wch: i > 0 ? 18 : table.kind === "summary" ? 44 : 16 }));
    // Excel's limits on a sheet name: 31 characters, none of these.
    const name = table.heading.replace(/[\\/?*[\]:]/g, " ").slice(0, 31);
    XLSX.utils.book_append_sheet(wb, sheet, name, true);
  }
  const text = [...head, "", doc.disclaimer, ...section(doc.notesTitle, doc.notes), ...section(doc.methodTitle, doc.method)];
  const notes = XLSX.utils.aoa_to_sheet(text.map((x) => [x]));
  notes["!cols"] = [{ wch: 120 }];
  XLSX.utils.book_append_sheet(wb, notes, doc.notesTitle.slice(0, 31), true);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

const section = (title: string, lines: string[]) => (lines.length ? ["", title, ...lines] : []);
