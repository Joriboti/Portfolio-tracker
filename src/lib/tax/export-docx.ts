import { zipFiles } from "../zip";
import { cellText, type DocTable, type ReportDoc } from "./report-doc";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** Text width of the page, in twentieths of a point. */
const PAGE = 9900;

const esc = (s: string) =>
  s
    // Characters XML 1.0 forbids: one of them and Word refuses the whole file.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

function paragraph(text: string, { style, bold, right }: { style?: string; bold?: boolean; right?: boolean } = {}): string {
  const props = (style ? `<w:pStyle w:val="${style}"/>` : "") + (right ? '<w:jc w:val="right"/>' : "");
  return (
    `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}` +
    `<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`
  );
}

function table(tb: DocTable, locale: string): string {
  const first = tb.kind === "summary" ? 0.5 : 1 / tb.columns.length;
  const widths = tb.columns.map((_, i) =>
    Math.round(PAGE * (i === 0 ? first : (1 - first) / (tb.columns.length - 1))),
  );
  const row = (cells: string[], bold: boolean, header = false) =>
    `<w:tr><w:trPr><w:cantSplit/>${header ? "<w:tblHeader/>" : ""}</w:trPr>` +
    cells
      .map(
        (c, i) =>
          `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>` +
          (header ? '<w:shd w:val="clear" w:color="auto" w:fill="F3EAD9"/>' : "") +
          `</w:tcPr>${paragraph(c, { style: "Cell", bold, right: tb.columns[i].right })}</w:tc>`,
      )
      .join("") +
    "</w:tr>";
  const text = (cells: DocTable["rows"][number]) => cells.map((c) => cellText(c, locale));
  const line = 'w:val="single" w:sz="4" w:space="0" w:color="E0D2B8"';
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${PAGE}" w:type="dxa"/><w:tblBorders><w:top ${line}/><w:bottom ${line}/>` +
    `<w:insideH ${line}/></w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>` +
    widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("") +
    "</w:tblGrid>" +
    row(tb.columns.map((c) => c.label), true, true) +
    tb.rows.map((r) => row(text(r), false)).join("") +
    (tb.total ? row(text(tb.total), true) : "") +
    "</w:tbl>"
  );
}

const style = (id: string, name: string, size: number, extra = "", para = "") =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:qFormat/>` +
  `<w:pPr>${para}</w:pPr><w:rPr>${extra}<w:sz w:val="${size}"/></w:rPr></w:style>`;

const STYLES =
  `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>` +
  '<w:sz w:val="19"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100"/></w:pPr></w:pPrDefault></w:docDefaults>' +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
  style("Title", "Title", 38, "<w:b/>") +
  style("Heading1", "heading 1", 25, "<w:b/>", '<w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="0"/>') +
  style("Sample", "Sample", 20, '<w:b/><w:color w:val="B0450F"/>') +
  style("Cell", "Cell", 16, "", '<w:spacing w:before="40" w:after="40"/>') +
  "</w:styles>";

const type = (part: string, kind: string) =>
  `<Override PartName="/word/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/>`;

export function reportToDocx(doc: ReportDoc): Uint8Array {
  const list = (title: string, lines: string[]) =>
    lines.length === 0 ? "" : paragraph(title, { style: "Heading1" }) + lines.map((l) => paragraph(`• ${l}`)).join("");
  const body =
    paragraph(doc.title, { style: "Title" }) +
    (doc.sample ? paragraph(doc.sample, { style: "Sample" }) : "") +
    paragraph(doc.disclaimer) +
    doc.tables.map((tb) => paragraph(tb.heading, { style: "Heading1" }) + table(tb, doc.locale)).join("") +
    list(doc.notesTitle, doc.notes) +
    list(doc.methodTitle, doc.method);
  const header = `TrimmTrack${doc.sample ? ` · ${doc.sample}` : ""}`;

  return zipFiles([
    {
      name: "[Content_Types].xml",
      text:
        `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        `<Default Extension="xml" ContentType="application/xml"/>${type("document", "document.main")}` +
        `${type("styles", "styles")}${type("header1", "header")}</Types>`,
    },
    {
      name: "_rels/.rels",
      text:
        `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    },
    {
      name: "word/_rels/document.xml.rels",
      text:
        `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/>` +
        `<Relationship Id="rId2" Type="${REL}/header" Target="header1.xml"/></Relationships>`,
    },
    { name: "word/styles.xml", text: STYLES },
    { name: "word/header1.xml", text: `${XML}<w:hdr ${W}>${paragraph(header, { style: "Cell" })}</w:hdr>` },
    {
      name: "word/document.xml",
      text:
        `${XML}<w:document ${W} xmlns:r="${REL}"><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rId2"/>` +
        '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1100" w:right="1000" w:bottom="1000" w:left="1000" w:header="500" w:footer="500" w:gutter="0"/>' +
        "</w:sectPr></w:body></w:document>",
    },
  ]);
}
