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
export const exportFileName = (projectTitle: string) => `${safeName(projectTitle)} - students comments.docx`;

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
