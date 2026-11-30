// Draws the annotated script: each photo with numbered underlines/brackets, and a margin of notes.
// Rendered in the teacher's browser (the free-plan Worker has no CPU to spare for images).
import type { MarkingReport, PhotoLocation } from "../../../worker/src/marking/schema";
import { commentsOf, commentText } from "./comments";

export type NoteKind = "error" | "improve";
export type PlacedNote = { n: number; kind: NoteKind; text: string; loc: PhotoLocation };
export type UnplacedNote = { kind: NoteKind; text: string };

export const COLORS: Record<NoteKind, string> = { error: "#d0161b", improve: "#e08a00" };
export const LEGEND: Record<NoteKind, string> = { error: "Error to fix (costs marks)", improve: "Worth improving (no marks lost by itself)" };

const clamp = (v: number) => Math.min(1000, Math.max(0, Number.isFinite(v) ? v : 0));

export type CoordinateUnit = "px" | "permille";

/** Reports say which unit their boxes use; older ones don't, and any value over 1000 means pixels. */
export function coordinateUnit(report: MarkingReport, declared?: string | null): CoordinateUnit {
  if (declared === "px" || declared === "permille") return declared;
  const all = [...report.corrections, ...report.optional_refinements, ...report.content.gaps].flatMap((n) => n.locations ?? []);
  return all.some((l) => Math.max(l.x0, l.x1, l.y0, l.y1) > 1000) ? "px" : "permille";
}

/**
 * Numbers every located note in reading order (page, then top to bottom, then left to right).
 * Boxes come back in thousandths of each page, whatever unit the report used.
 */
export function collectNotes(report: MarkingReport, pageSizes: { width: number; height: number }[], unit: CoordinateUnit = "permille") {
  const pageCount = pageSizes.length;
  const raw: { kind: NoteKind; text: string; locs: PhotoLocation[] }[] = [
    ...report.corrections.map((c) => ({ kind: "error" as const, text: c.student_note || `'${c.original}' → '${c.correction}'.`, locs: c.locations ?? [] })),
    ...report.optional_refinements.map((o) => ({ kind: "improve" as const, text: o.student_note || o.suggestion, locs: o.locations ?? [] })),
    ...report.content.gaps.map((g) => ({ kind: "improve" as const, text: g.student_note || g.feasible_revision, locs: g.locations ?? [] })),
  ];
  const placed: Omit<PlacedNote, "n">[] = [];
  const unplaced: UnplacedNote[] = [];
  for (const r of raw) {
    const locs = r.locs
      .filter((l) => Number.isInteger(l.page) && l.page >= 1 && l.page <= pageCount)
      .map((l) => {
        const size = pageSizes[l.page - 1];
        const sx = unit === "px" ? 1000 / size.width : 1;
        const sy = unit === "px" ? 1000 / size.height : 1;
        const [x0, x1] = [clamp(l.x0 * sx), clamp(l.x1 * sx)].sort((a, b) => a - b);
        const [y0, y1] = [clamp(l.y0 * sy), clamp(l.y1 * sy)].sort((a, b) => a - b);
        return { page: l.page, x0, x1, y0, y1 };
      });
    if (locs.length === 0) unplaced.push({ kind: r.kind, text: r.text });
    for (const loc of locs) placed.push({ kind: r.kind, text: r.text, loc });
  }
  placed.sort((a, b) => a.loc.page - b.loc.page || a.loc.y1 - b.loc.y1 || a.loc.x0 - b.loc.x0);
  return { placed: placed.map((p, i) => ({ ...p, n: i + 1 })), unplaced };
}

export type Scores = {
  guideName: string;
  content: { mark: number; outOf: number };
  language: { mark: number; outOf: number };
};

const H = 2000; // page height in px; photos are scaled to this
const PANEL = 660;
const FONT = "Helvetica, Arial, sans-serif";
const TEXT = "#333";
const PAD = 32;

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (ctx.measureText(tryLine).width > width && line) {
        lines.push(line);
        line = word;
      } else line = tryLine;
    }
    lines.push(line);
  }
  return lines;
}

function marker(ctx: CanvasRenderingContext2D, x: number, y: number, n: number, kind: NoteKind) {
  ctx.beginPath();
  ctx.arc(x, y, 17, 0, Math.PI * 2);
  ctx.fillStyle = COLORS[kind];
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.font = `bold ${n > 99 ? 14 : 17}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(n), x, y + 1);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

type Block = { height: number; desiredY: number; draw: (y: number) => void };

/** Places blocks near their desired y without overlapping, inside [top, bottom]. Returns false if they can't fit. */
function placeBlocks(blocks: Block[], top: number, bottom: number, gap: number) {
  const ys: number[] = [];
  let cursor = top;
  for (const b of blocks) {
    const y = Math.max(b.desiredY, cursor);
    ys.push(y);
    cursor = y + b.height + gap;
  }
  let limit = bottom;
  for (let i = blocks.length - 1; i >= 0; i--) {
    ys[i] = Math.min(ys[i], limit - blocks[i].height);
    limit = ys[i] - gap;
  }
  if (blocks.length && ys[0] < top) return null;
  return ys;
}

/**
 * Renders one script page. `header` goes on the first page; `closing` (final comments) on the last page when it fits.
 * Returns the canvas and whether the closing comments were drawn.
 */
export function renderPage(opts: {
  photo: CanvasImageSource & { width: number; height: number };
  pageNumber: number;
  notes: PlacedNote[];
  header?: Scores & { commentsOnPage: number };
  closing?: { title: string; body: string }[];
}): { canvas: HTMLCanvasElement; closingDrawn: boolean } {
  const scale = H / opts.photo.height;
  const photoW = Math.round(opts.photo.width * scale);
  const canvas = document.createElement("canvas");
  canvas.width = photoW + PANEL;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, H);
  ctx.drawImage(opts.photo, 0, 0, photoW, H);
  ctx.fillStyle = "#f6f6f6";
  ctx.fillRect(photoW, 0, PANEL, H);

  // Marks on the photo.
  const anchorY = new Map<number, number>();
  for (const note of opts.notes) {
    const x0 = (note.loc.x0 / 1000) * photoW;
    const x1 = (note.loc.x1 / 1000) * photoW;
    const y0 = (note.loc.y0 / 1000) * H;
    const y1 = (note.loc.y1 / 1000) * H;
    ctx.strokeStyle = COLORS[note.kind];
    ctx.lineWidth = 4;
    if (y1 - y0 > H * 0.06) {
      // A passage: bracket in the left margin.
      const bx = Math.max(20, x0 - 26);
      ctx.beginPath();
      ctx.moveTo(bx + 14, y0);
      ctx.lineTo(bx, y0);
      ctx.lineTo(bx, y1);
      ctx.lineTo(bx + 14, y1);
      ctx.stroke();
      marker(ctx, bx, Math.max(18, y0 - 22), note.n, note.kind);
      anchorY.set(note.n, y0);
    } else {
      ctx.beginPath();
      ctx.moveTo(x0, y1 + 3);
      ctx.lineTo(x1, y1 + 3);
      ctx.stroke();
      marker(ctx, Math.min(photoW - 18, x1 + 14), y1 + 3, note.n, note.kind);
      anchorY.set(note.n, y1);
    }
  }

  const px = photoW + PAD;
  const textX = px + 44;
  const textW = PANEL - PAD * 2 - 44;
  let top = 60;

  // Score box and legend.
  if (opts.header) {
    const h = opts.header;
    ctx.fillStyle = "#fff";
    ctx.fillRect(px, 60, PANEL - PAD * 2, 170);
    ctx.strokeStyle = "#ddd";
    ctx.lineWidth = 2;
    ctx.strokeRect(px, 60, PANEL - PAD * 2, 170);
    ctx.fillStyle = TEXT;
    ctx.font = `bold 30px ${FONT}`;
    ctx.fillText(h.guideName, px + 22, 108);
    ctx.font = `24px ${FONT}`;
    ctx.fillText(`Content ${h.content.mark}/${h.content.outOf}   |   Language ${h.language.mark}/${h.language.outOf}`, px + 22, 150);
    ctx.font = `bold 32px ${FONT}`;
    ctx.fillText(`Total ${h.content.mark + h.language.mark}/${h.content.outOf + h.language.outOf}`, px + 22, 200);
    ctx.font = `22px ${FONT}`;
    ctx.fillText(`Comments on page ${h.commentsOnPage}.`, px + 10, 285);
    (["error", "improve"] as const).forEach((k, i) => {
      ctx.fillStyle = COLORS[k];
      ctx.fillRect(px + 10, 315 + i * 42, 22, 22);
      ctx.fillStyle = TEXT;
      ctx.fillText(LEGEND[k], px + 46, 334 + i * 42);
    });
    top = 420;
  }

  // Margin notes, each near its mark, nudged apart so none overlap.
  let ys: number[] | null = null;
  let blocks: Block[] = [];
  for (const size of [24, 21, 18, 15]) {
    const lh = Math.round(size * 1.25);
    ctx.font = `${size}px ${FONT}`;
    blocks = opts.notes.map((note) => {
      const lines = wrap(ctx, note.text, textW);
      return {
        height: Math.max(36, lines.length * lh),
        desiredY: (anchorY.get(note.n) ?? 0) - 18,
        draw: (y: number) => {
          marker(ctx, px + 16, y + 17, note.n, note.kind);
          ctx.fillStyle = TEXT;
          ctx.font = `${size}px ${FONT}`;
          lines.forEach((l, i) => ctx.fillText(l, textX, y + size + i * lh));
        },
      };
    });
    ys = placeBlocks(blocks, top, H - 40, 14);
    if (ys) break;
  }
  // As a last resort, stack from the top at the smallest size.
  if (!ys) {
    let y = top;
    ys = blocks.map((b) => {
      const at = y;
      y += b.height + 8;
      return at;
    });
  }
  blocks.forEach((b, i) => b.draw(ys![i]));
  const notesBottom = blocks.length ? ys[ys.length - 1] + blocks[blocks.length - 1].height : top;

  // Closing comments, if they fit below the notes.
  let closingDrawn = false;
  if (opts.closing) {
    closingDrawn = drawClosing(ctx, opts.closing, px, notesBottom + 50, PANEL - PAD * 2, H - 40, true);
  }
  return { canvas, closingDrawn };
}

/** Draws "Comments" sections. With dryRun-style check: returns false (drawing nothing) if they don't fit. */
function drawClosing(
  ctx: CanvasRenderingContext2D,
  sections: { title: string; body: string }[],
  x: number,
  y: number,
  width: number,
  bottom: number,
  mustFit: boolean,
) {
  const size = 23;
  const lh = 30;
  ctx.font = `${size}px ${FONT}`;
  const wrapped = sections.map((s) => ({ title: s.title, lines: wrap(ctx, s.body, width) }));
  const height = 70 + wrapped.reduce((h, s) => h + 50 + s.lines.length * lh + 36, 0);
  if (mustFit && y + height > bottom) return false;
  ctx.strokeStyle = "#ccc";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + width, y);
  ctx.stroke();
  ctx.fillStyle = TEXT;
  ctx.font = `bold 30px ${FONT}`;
  ctx.fillText("Comments", x, y + 50);
  let cy = y + 100;
  for (const s of wrapped) {
    ctx.font = `bold 24px ${FONT}`;
    ctx.fillText(s.title, x, cy);
    cy += 38;
    ctx.font = `${size}px ${FONT}`;
    for (const l of s.lines) {
      ctx.fillText(l, x, cy);
      cy += lh;
    }
    cy += 36;
  }
  return true;
}

/** A text-only page for closing comments that didn't fit on the last script page. */
export function renderCommentsPage(sections: { title: string; body: string }[], width: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, H);
  drawClosing(ctx, sections, 120, 120, Math.min(1400, width - 240), H - 60, false);
  return canvas;
}

export async function loadImage(url: string) {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error("Couldn't load a page photo.");
  const blob = await res.blob();
  const src = URL.createObjectURL(blob);
  const img = new Image();
  img.src = src;
  await img.decode();
  return img; // object URL kept alive for the page's lifetime; fine for a handful of photos
}

/** Builds every annotated page for one pupil. */
export function renderScript(args: {
  photos: (HTMLImageElement)[];
  report: MarkingReport;
  scores: Scores;
  unit: CoordinateUnit;
}) {
  const sizes = args.photos.map((p) => ({ width: p.naturalWidth || p.width, height: p.naturalHeight || p.height }));
  const { placed, unplaced } = collectNotes(args.report, sizes, args.unit);
  const comments = commentsOf(args.report);
  const closing = [
    { title: `Content (${args.scores.content.mark}/${args.scores.content.outOf})`, body: commentText(comments.content) },
    { title: `Language (${args.scores.language.mark}/${args.scores.language.outOf})`, body: commentText(comments.language) },
  ];
  if (unplaced.length) closing.push({ title: "Also look at", body: unplaced.map((u) => `• ${u.text}`).join("\n") });
  const last = args.photos.length;
  const canvases: HTMLCanvasElement[] = [];
  let closingDrawn = false;
  args.photos.forEach((photo, i) => {
    const page = i + 1;
    const r = renderPage({
      photo,
      pageNumber: page,
      notes: placed.filter((p) => p.loc.page === page),
      header: page === 1 ? { ...args.scores, commentsOnPage: last } : undefined,
      closing: page === last ? closing : undefined,
    });
    closingDrawn ||= r.closingDrawn;
    canvases.push(r.canvas);
  });
  if (!closingDrawn) canvases.push(renderCommentsPage(closing, canvases[0]?.width ?? 2000));
  return canvases;
}

/** Combines the rendered pages into one PDF file. pdf-lib is only downloaded when needed. */
export async function canvasesToPdf(canvases: HTMLCanvasElement[], title: string) {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setProducer("MarkingPod");
  for (const c of canvases) {
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Couldn't draw a page."))), "image/jpeg", 0.85));
    const img = await pdf.embedJpg(await blob.arrayBuffer());
    const k = 0.36; // px → pt, so a page is roughly A4-height
    const page = pdf.addPage([c.width * k, c.height * k]);
    page.drawImage(img, { x: 0, y: 0, width: c.width * k, height: c.height * k });
  }
  return new Blob([(await pdf.save()) as BlobPart], { type: "application/pdf" });
}
