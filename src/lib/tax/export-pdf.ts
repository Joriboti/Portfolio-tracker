import { A4_WIDTH, PdfDoc, measureText, type PdfFont, type Rgb } from "../pdf";
import { cellText, type DocTable, type ReportDoc } from "./report-doc";

const INK: Rgb = [29, 21, 16];
const SOFT: Rgb = [110, 98, 82];
const LINE: Rgb = [224, 210, 184];
const BRAND: Rgb = [176, 69, 15];
const M = 40;
const WIDTH = A4_WIDTH - M * 2;
const BOTTOM = 790;

// Spaces and signs the base fonts can't show.
const clean = (s: string) => s.replace(/[\u202f\u2009]/g, "\u00a0").replace(/\u2212/g, "-");

export function wrap(text: string, width: number, size: number, font: PdfFont = "sans"): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && measureText(next, size, font) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  return [...lines, line];
}

export function reportToPdf(doc: ReportDoc): PdfDoc {
  const pdf = new PdfDoc();
  let y = 0;

  const footer = () => {
    wrap(clean(doc.disclaimer), WIDTH, 7).forEach((l, i) => pdf.text(l, M, 806 + i * 9, { size: 7, color: SOFT }));
    pdf.text(String(pdf.pageCount), M + WIDTH, 806 + 18, { size: 7, color: SOFT, align: "right" });
  };
  const open = () => {
    pdf.text("TrimmTrack", M, 36, { size: 9, font: "sansBold", color: BRAND });
    if (doc.sample) pdf.text(clean(doc.sample), M + WIDTH, 36, { size: 9, font: "sansBold", color: BRAND, align: "right" });
    y = 62;
  };
  const room = (h: number, after?: () => void) => {
    if (y + h <= BOTTOM) return;
    footer();
    pdf.addPage();
    open();
    after?.();
  };
  const paragraph = (text: string, bullet = false) => {
    const x = bullet ? M + 10 : M;
    const lines = wrap(clean(text), WIDTH - (x - M), 9);
    room(lines.length * 12);
    if (bullet) pdf.text("•", M, y, { size: 9, color: BRAND });
    for (const l of lines) {
      pdf.text(l, x, y, { size: 9, color: INK });
      y += 12;
    }
    y += 3;
  };
  const heading = (text: string, needs: number) => {
    y += 10;
    room(needs);
    pdf.text(clean(text), M, y, { size: 12, font: "sansBold", color: INK });
    y += 18;
  };

  const drawTable = (table: DocTable) => {
    const size = 8;
    const body = [...table.rows, ...(table.total ? [table.total] : [])].map((r) =>
      r.map((c) => clean(cellText(c, doc.locale))),
    );
    // Columns as wide as what they hold, plus an even share of what is left.
    const natural = table.columns.map((c, i) =>
      Math.max(measureText(clean(c.label), 7.5, "sansBold"), ...body.map((r) => measureText(r[i], size, "sansBold"))) + 8,
    );
    const total = natural.reduce((s, w) => s + w, 0);
    const widths = natural.map((w) => (total > WIDTH ? (w * WIDTH) / total : w + (WIDTH - total) / natural.length));
    const row = (cells: string[], opts: { size: number; bold: boolean; color: Rgb }) => {
      let x = M;
      cells.forEach((text, i) => {
        const right = table.columns[i].right;
        pdf.textEllipsized(text, right ? x + widths[i] - 4 : x, y, widths[i] - 4, {
          size: opts.size, font: opts.bold ? "sansBold" : "sans", color: opts.color, align: right ? "right" : "left",
        });
        x += widths[i];
      });
      pdf.line(M, y + 5, M + WIDTH, y + 5, LINE);
      y += 16;
    };
    const header = () => row(table.columns.map((c) => clean(c.label)), { size: 7.5, bold: true, color: SOFT });
    heading(table.heading, 70);
    header();
    body.forEach((cells, i) => {
      room(16, header);
      row(cells, { size, bold: !!table.total && i === body.length - 1, color: INK });
    });
  };

  open();
  y = 72;
  pdf.text(clean(doc.title), M, y, { size: 19, font: "sansBold", color: INK });
  y += 14;
  doc.tables.forEach(drawTable);
  if (doc.notes.length > 0) {
    heading(doc.notesTitle, 60);
    doc.notes.forEach((n) => paragraph(n, true));
  }
  heading(doc.methodTitle, 60);
  doc.method.forEach((m) => paragraph(m, true));
  footer();
  return pdf;
}
