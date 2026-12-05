// Students' comments as a Word (.docx) file, built in the browser from the saved comments: no AI and
// no server work. Two pupils per A4 landscape page, to be cut into two A5 slips. The docx library is downloaded only when the button is first used.
import { COMMENT_PARTS, isStructured, type CommentView } from "./comments";

export type CommentPupil = {
  name: string;
  classLabel: string | null;
  comments: { content: CommentView; language: CommentView } | null;
};

/** Browsers drop a download name with some characters (long dashes, apostrophes), so keep it plain. */
const safeName = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u2012-\u2015]/g, "-")
    .replace(/[^A-Za-z0-9 ._()-]+/g, "")
    .replace(/\s+/g, " ")
    .trim() || "Project";
export const exportFileName = (projectTitle: string, ext: "docx" | "pdf" = "docx", suffix = "") =>
  `${safeName(projectTitle)} - students comments${suffix}.${ext}`;

/** "What's good / What to improve / Suggestions" with bullet points, or an older report's single comment. */
function commentLines(c: CommentView | undefined): { heading?: string; text: string }[] {
  if (!c) return [{ text: "No comment." }];
  if (!isStructured(c)) return [{ text: c.text || "No comment." }];
  const out: { heading?: string; text: string }[] = [];
  for (const part of COMMENT_PARTS) {
    if (!c[part.key].length) continue;
    out.push({ heading: part.label, text: "" });
    for (const point of c[part.key]) out.push({ text: `• ${point}` });
  }
  return out.length ? out : [{ text: "No comment." }];
}

// ---------------------------------------------------------------- Word

const NAVY = "0C406E";
const PART_COLOUR: Record<string, string> = { "What's good": "047857", "What to improve": "B45309", Suggestions: "0C406E" };

// A4 landscape in twips (1 cm = 567), cut down the middle into two A5 portrait halves, one pupil on each.
const PAGE_W = 16838;
const PAGE_H = 11906;
const MARGIN = 567; // 1 cm all round, so the cut line sits exactly at the middle of the sheet
const HALF_W = (PAGE_W - 2 * MARGIN) / 2;
const GUTTER = 397; // 0.7 cm between each table and the cut line
const INNER_W = HALF_W - 2 * GUTTER;

/** Pupils in pairs: one A4 landscape page per pair, cut into two A5 slips. */
export const pairUp = <T>(items: T[]): [T, T | null][] => {
  const out: [T, T | null][] = [];
  for (let i = 0; i < items.length; i += 2) out.push([items[i], items[i + 1] ?? null]);
  return out;
};

export async function buildCommentsDocx(projectTitle: string, pupils: CommentPupil[]): Promise<Blob> {
  const d = await import("docx");
  const none = { style: d.BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const cut = { style: d.BorderStyle.DASHED, size: 8, color: "94A3B8" };
  const thin = { style: d.BorderStyle.SINGLE, size: 4, color: "CBD5E1" };
  const cellMargins = { top: 100, bottom: 100, left: 140, right: 140 };
  const col = INNER_W / 2;

  const commentCell = (c: CommentView | undefined) =>
    new d.TableCell({
      width: { size: col, type: d.WidthType.DXA },
      margins: cellMargins,
      verticalAlign: d.VerticalAlign.TOP,
      children: commentLines(c).map((l) =>
        l.heading
          ? new d.Paragraph({
              spacing: { before: 80, after: 20 },
              children: [new d.TextRun({ text: l.heading.toUpperCase(), bold: true, size: 16, color: PART_COLOUR[l.heading] ?? NAVY })],
            })
          : new d.Paragraph({ spacing: { after: 40 }, indent: { left: 200, hanging: 200 }, children: [new d.TextRun({ text: l.text, size: 19 })] }),
      ),
    });

  const tableFor = (p: CommentPupil) =>
    new d.Table({
      width: { size: INNER_W, type: d.WidthType.DXA },
      columnWidths: [col, col],
      layout: d.TableLayoutType.FIXED,
      borders: { top: thin, bottom: thin, left: thin, right: thin, insideHorizontal: thin, insideVertical: thin },
      rows: [
        new d.TableRow({
          children: [
            new d.TableCell({
              columnSpan: 2,
              width: { size: INNER_W, type: d.WidthType.DXA },
              margins: cellMargins,
              shading: { type: d.ShadingType.CLEAR, color: "auto", fill: "EEF6FF" },
              children: [
                new d.Paragraph({
                  children: [
                    new d.TextRun({ text: p.name, bold: true, size: 26, color: "0F172A" }),
                    ...(p.classLabel ? [new d.TextRun({ text: `   ${p.classLabel}`, size: 20, color: "64748B" })] : []),
                  ],
                }),
                new d.Paragraph({ children: [new d.TextRun({ text: projectTitle, size: 16, color: "64748B" })] }),
              ],
            }),
          ],
        }),
        new d.TableRow({
          children: ["Content", "Language"].map(
            (h) =>
              new d.TableCell({
                width: { size: col, type: d.WidthType.DXA },
                margins: { ...cellMargins, top: 60, bottom: 60 },
                shading: { type: d.ShadingType.CLEAR, color: "auto", fill: "F8FAFC" },
                children: [new d.Paragraph({ children: [new d.TextRun({ text: h, bold: true, size: 20, color: "334155" })] })],
              }),
          ),
        }),
        new d.TableRow({ children: [commentCell(p.comments?.content), commentCell(p.comments?.language)] }),
      ],
    });

  // One half of the sheet: the pupil's table, kept clear of the cut line (an empty half for an odd last pupil).
  const half = (p: CommentPupil | null, side: "left" | "right") =>
    new d.TableCell({
      width: { size: HALF_W, type: d.WidthType.DXA },
      margins: { top: 0, bottom: 0, left: GUTTER, right: GUTTER },
      verticalAlign: d.VerticalAlign.TOP,
      borders: { top: none, bottom: none, left: side === "right" ? cut : none, right: side === "left" ? cut : none },
      children: p ? [tableFor(p), new d.Paragraph({ children: [] })] : [new d.Paragraph({ children: [] })],
    });

  const sheet = new d.Table({
    width: { size: PAGE_W - 2 * MARGIN, type: d.WidthType.DXA },
    columnWidths: [HALF_W, HALF_W],
    layout: d.TableLayoutType.FIXED,
    borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: cut },
    rows: pairUp(pupils).map(
      ([left, right]) =>
        new d.TableRow({
          // Each pair fills one page, so the dashed cut line runs the full height of the sheet.
          height: { value: PAGE_H - 2 * MARGIN - 300, rule: d.HeightRule.ATLEAST },
          cantSplit: true,
          children: [half(left, "left"), half(right, "right")],
        }),
    ),
  });

  const doc = new d.Document({
    creator: "MarkingPod",
    title: `${projectTitle} - students' comments`,
    styles: { default: { document: { run: { font: "Calibri", size: 20 } } } },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838, orientation: d.PageOrientation.LANDSCAPE }, // A4, swapped to landscape
            margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
          },
        },
        // Word needs a paragraph after a table; keep it tiny so it doesn't spill onto an extra page.
        children: [sheet, new d.Paragraph({ spacing: { before: 0, after: 0, line: 20, lineRule: d.LineRuleType.EXACT }, children: [] })],
      },
    ],
  });
  return d.Packer.toBlob(doc);
}

// ---------------------------------------------------------------- PDF

type PdfFont = { widthOfTextAtSize(text: string, size: number): number };

/** Standard PDF fonts only cover Western characters; swap anything else for a plain stand-in. */
function printable(font: PdfFont, text: string) {
  let out = "";
  for (const ch of text.replace(/\s+/g, " ")) {
    try {
      font.widthOfTextAtSize(ch, 10);
      out += ch;
    } catch {
      out += "?";
    }
  }
  return out;
}

/** Splits text into lines that fit the width (very long words are broken). */
export function wrapText(text: string, width: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ").filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    while (measure(line) > width && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && measure(line.slice(0, cut)) > width) cut--;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

const hex = (h: string) => [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255] as const;

export type PdfLayout = "a5-slips" | "a4";

/**
 * Comments as a PDF ready to print.
 * - "a5-slips": the Word file's layout, A4 landscape with two pupils per page, cut into two A5 slips.
 * - "a4": one pupil per A4 portrait page, in larger text.
 */
export async function buildCommentsPdf(projectTitle: string, pupils: CommentPupil[], pdfLayout: PdfLayout = "a5-slips"): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const colour = (h: string) => rgb(...hex(h));
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${projectTitle} - students' comments`);
  pdf.setProducer("MarkingPod");
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const slips = pdfLayout === "a5-slips";
  const PW = slips ? 841.89 : 595.28; // A4, in points
  const PH = slips ? 595.28 : 841.89;
  const M = slips ? 28.35 : 42.5; // 1 cm, or 1.5 cm for a full page
  const HALF = (PW - 2 * M) / 2;
  const GAP = 19.85; // 0.7 cm from the cut line
  const W = slips ? HALF - 2 * GAP : PW - 2 * M;
  const PAD = slips ? 6 : 9;
  const NAME = slips ? 13 : 18; // name size
  const SUB = slips ? 8 : 10; // project title size
  const COL = W / 2;
  const LINE = 1.25;

  type Run = { text: string; font: typeof regular; size: number; colour: string; indent: number; gapBefore: number };
  /** One comment column as wrapped lines, at body size `size`. */
  const columnRuns = (c: CommentView | undefined, size: number): Run[] => {
    const runs: Run[] = [];
    const inner = COL - 2 * PAD;
    for (const l of commentLines(c)) {
      if (l.heading) {
        const text = printable(bold, l.heading.toUpperCase());
        runs.push({ text, font: bold, size: size * 0.82, colour: PART_COLOUR[l.heading] ?? NAVY, indent: 0, gapBefore: runs.length ? size * 0.6 : 0 });
        continue;
      }
      const bullet = l.text.startsWith("• ");
      const body = printable(regular, bullet ? l.text.slice(2) : l.text);
      const indent = bullet ? size * 0.9 : 0;
      wrapText(body, inner - indent, (t) => regular.widthOfTextAtSize(t, size)).forEach((t, i) =>
        runs.push({ text: i === 0 && bullet ? `\u2022 ${t}` : t, font: regular, size, colour: "1E293B", indent: i === 0 && bullet ? 0 : indent, gapBefore: i === 0 ? size * 0.2 : 0 }),
      );
    }
    return runs;
  };
  const runsHeight = (runs: Run[]) => runs.reduce((h, r) => h + r.gapBefore + r.size * LINE, 0);

  /** Lays out one slip, shrinking the text until it fits the A5 half. */
  const layout = (p: CommentPupil) => {
    for (let size = slips ? 9.5 : 12; ; size -= 0.5) {
      const content = columnRuns(p.comments?.content, size);
      const language = columnRuns(p.comments?.language, size);
      const header = NAME * LINE + SUB * LINE + 2 * PAD;
      const colHead = size * LINE + 2 * PAD;
      const body = Math.max(runsHeight(content), runsHeight(language)) + 2 * PAD;
      if (header + colHead + body <= PH - 2 * M || size <= 6) return { size, content, language, header, colHead, body };
    }
  };

  const drawSlip = (page: ReturnType<typeof pdf.addPage>, p: CommentPupil, x: number) => {
    const L = layout(p);
    const border = { borderColor: colour("CBD5E1"), borderWidth: 0.6 };
    let top = PH - M;
    // Name row
    page.drawRectangle({ x, y: top - L.header, width: W, height: L.header, color: colour("EEF6FF"), ...border });
    const name = printable(bold, p.name);
    page.drawText(name, { x: x + PAD, y: top - PAD - NAME, size: NAME, font: bold, color: colour("0F172A") });
    if (p.classLabel) {
      page.drawText(printable(regular, p.classLabel), { x: x + PAD + bold.widthOfTextAtSize(name, NAME) + 8, y: top - PAD - NAME, size: SUB + 1, font: regular, color: colour("64748B") });
    }
    page.drawText(printable(regular, projectTitle), { x: x + PAD, y: top - PAD - NAME * LINE - SUB, size: SUB, font: regular, color: colour("64748B") });
    top -= L.header;
    // Column headings
    for (const [i, h] of ["Content", "Language"].entries()) {
      page.drawRectangle({ x: x + i * COL, y: top - L.colHead, width: COL, height: L.colHead, color: colour("F8FAFC"), ...border });
      page.drawText(h, { x: x + i * COL + PAD, y: top - PAD - L.size, size: L.size, font: bold, color: colour("334155") });
    }
    top -= L.colHead;
    // Comments
    for (const [i, runs] of [L.content, L.language].entries()) {
      page.drawRectangle({ x: x + i * COL, y: top - L.body, width: COL, height: L.body, ...border });
      let y = top - PAD;
      for (const r of runs) {
        y -= r.gapBefore + r.size * LINE;
        page.drawText(r.text, { x: x + i * COL + PAD + r.indent, y: y + r.size * (LINE - 1), size: r.size, font: r.font, color: colour(r.colour) });
      }
    }
  };

  if (!slips) {
    for (const p of pupils) drawSlip(pdf.addPage([PW, PH]), p, M);
  }
  for (const [left, right] of slips ? pairUp(pupils) : []) {
    const page = pdf.addPage([PW, PH]);
    page.drawLine({ start: { x: PW / 2, y: M / 2 }, end: { x: PW / 2, y: PH - M / 2 }, thickness: 0.8, color: colour("94A3B8"), dashArray: [5, 4] });
    drawSlip(page, left, M + GAP);
    if (right) drawSlip(page, right, PW / 2 + GAP);
  }
  return new Blob([(await pdf.save()) as BlobPart], { type: "application/pdf" });
}

// ---------------------------------------------------------------- save

/** Phones: the share sheet (save to Files, open in Word, send). Elsewhere: a normal download. */
export async function saveFile(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    // Files only: on iPhone/iPad a title is saved as an extra text file next to the document.
    await navigator.share({ files: [file] }).catch(() => {});
    return;
  }
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
