// Students' comments as Word (.docx) and Excel (.xlsx) files, built in the browser from the saved
// comments: no AI and no server work. Each library is downloaded only when its button is first used.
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
export const exportFileName = (projectTitle: string, ext: "docx" | "xlsx") => `${safeName(projectTitle)} - students comments.${ext}`;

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

const plainText = (c: CommentView | undefined) =>
  commentLines(c)
    .map((l) => (l.heading ? `${l.heading}:` : l.text))
    .join("\n");

// ---------------------------------------------------------------- Word

const NAVY = "0C406E";
const PART_COLOUR: Record<string, string> = { "What's good": "047857", "What to improve": "B45309", Suggestions: "0C406E" };

export async function buildCommentsDocx(projectTitle: string, pupils: CommentPupil[]): Promise<Blob> {
  const d = await import("docx");
  const dashed = { style: d.BorderStyle.DASHED, size: 8, color: "94A3B8" };
  const thin = { style: d.BorderStyle.SINGLE, size: 4, color: "CBD5E1" };
  const cellMargins = { top: 100, bottom: 100, left: 140, right: 140 };

  const commentCell = (c: CommentView | undefined) =>
    new d.TableCell({
      width: { size: 50, type: d.WidthType.PERCENTAGE },
      margins: cellMargins,
      verticalAlign: d.VerticalAlign.TOP,
      borders: { top: thin, bottom: dashed, left: dashed, right: dashed },
      children: commentLines(c).map((l) =>
        l.heading
          ? new d.Paragraph({
              spacing: { before: 80, after: 20 },
              children: [new d.TextRun({ text: l.heading.toUpperCase(), bold: true, size: 16, color: PART_COLOUR[l.heading] ?? NAVY })],
            })
          : new d.Paragraph({ spacing: { after: 40 }, indent: { left: 200, hanging: 200 }, children: [new d.TextRun({ text: l.text, size: 20 })] }),
      ),
    });

  const tableFor = (p: CommentPupil) =>
    new d.Table({
      width: { size: 100, type: d.WidthType.PERCENTAGE },
      borders: { top: dashed, bottom: dashed, left: dashed, right: dashed, insideHorizontal: thin, insideVertical: thin },
      rows: [
        new d.TableRow({
          cantSplit: true,
          children: [
            new d.TableCell({
              columnSpan: 2,
              margins: cellMargins,
              shading: { type: d.ShadingType.CLEAR, color: "auto", fill: "EEF6FF" },
              children: [
                new d.Paragraph({
                  children: [
                    new d.TextRun({ text: p.name, bold: true, size: 26, color: "0F172A" }),
                    ...(p.classLabel ? [new d.TextRun({ text: `   ${p.classLabel}`, size: 20, color: "64748B" })] : []),
                  ],
                }),
              ],
            }),
          ],
        }),
        new d.TableRow({
          cantSplit: true,
          tableHeader: false,
          children: ["Content", "Language"].map(
            (h) =>
              new d.TableCell({
                width: { size: 50, type: d.WidthType.PERCENTAGE },
                margins: { ...cellMargins, top: 60, bottom: 60 },
                shading: { type: d.ShadingType.CLEAR, color: "auto", fill: "F8FAFC" },
                children: [new d.Paragraph({ children: [new d.TextRun({ text: h, bold: true, size: 20, color: "334155" })] })],
              }),
          ),
        }),
        new d.TableRow({ cantSplit: true, children: [commentCell(p.comments?.content), commentCell(p.comments?.language)] }),
      ],
    });

  const children: (InstanceType<typeof d.Paragraph> | InstanceType<typeof d.Table>)[] = [
    new d.Paragraph({ children: [new d.TextRun({ text: "Students' comments", bold: true, size: 32, color: NAVY })] }),
    new d.Paragraph({
      spacing: { after: 240 },
      children: [new d.TextRun({ text: `${projectTitle} · cut along the dashed lines and attach each table to the pupil's script`, size: 18, color: "64748B" })],
    }),
  ];
  for (const p of pupils) {
    children.push(tableFor(p));
    children.push(new d.Paragraph({ spacing: { after: 240 }, children: [] }));
  }

  const doc = new d.Document({
    creator: "MarkingPod",
    title: `${projectTitle} - students' comments`,
    styles: { default: { document: { run: { font: "Calibri", size: 20 } } } },
    sections: [
      {
        properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 850, bottom: 850, left: 850, right: 850 } } }, // A4, 1.5 cm
        children,
      },
    ],
  });
  return d.Packer.toBlob(doc);
}

// ---------------------------------------------------------------- Excel

export async function buildCommentsXlsx(projectTitle: string, pupils: CommentPupil[]): Promise<Blob> {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const border = { borderColor: "#94A3B8", borderStyle: "thin" as const };

  // Sheet 1 mirrors the cut-out tables: name above two columns, Content and Language.
  const tables: Parameters<typeof writeXlsxFile>[0] = [];
  const rows = tables as unknown as unknown[][];
  rows.push([{ value: `Students' comments · ${projectTitle}`, columnSpan: 2, fontWeight: "bold", fontSize: 14, textColor: "#0C406E" }, null]);
  rows.push([null, null]);
  for (const p of pupils) {
    rows.push([
      { value: p.classLabel ? `${p.name}  (${p.classLabel})` : p.name, columnSpan: 2, fontWeight: "bold", fontSize: 13, backgroundColor: "#EEF6FF", ...border },
      null,
    ]);
    rows.push([
      { value: "Content", fontWeight: "bold", backgroundColor: "#F1F5F9", ...border },
      { value: "Language", fontWeight: "bold", backgroundColor: "#F1F5F9", ...border },
    ]);
    rows.push([
      { value: plainText(p.comments?.content), wrap: true, alignVertical: "top", ...border },
      { value: plainText(p.comments?.language), wrap: true, alignVertical: "top", ...border },
    ]);
    rows.push([null, null]);
  }

  // Sheet 2: one row per pupil, easy to sort and filter.
  const list: unknown[][] = [
    ["Name", "Class", "Content", "Language"].map((h) => ({ value: h, fontWeight: "bold", backgroundColor: "#F1F5F9", ...border })),
    ...pupils.map((p) => [
      { value: p.name, alignVertical: "top" },
      { value: p.classLabel ?? "", alignVertical: "top" },
      { value: plainText(p.comments?.content), wrap: true, alignVertical: "top" },
      { value: plainText(p.comments?.language), wrap: true, alignVertical: "top" },
    ]),
  ];

  const result = writeXlsxFile(
    [
      // Landscape, with widths that fit an A4 page, so printing keeps both columns side by side.
      { data: rows, sheet: "Comment tables", columns: [{ width: 62 }, { width: 62 }], orientation: "landscape" },
      {
        data: list,
        sheet: "One row per pupil",
        columns: [{ width: 20 }, { width: 8 }, { width: 50 }, { width: 50 }],
        stickyRowsCount: 1,
        orientation: "landscape",
      },
    ] as never,
    { fontFamily: "Calibri", fontSize: 11 },
  );
  return result.toBlob();
}

// ---------------------------------------------------------------- save

/** Phones: the share sheet (save to Files, open in Word or Excel, send). Elsewhere: a normal download. */
export async function saveFile(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: name }).catch(() => {});
    return;
  }
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
