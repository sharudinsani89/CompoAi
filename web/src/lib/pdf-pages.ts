// Turns each page of a PDF into a JPEG, in the browser, so PDFs go through the same pipeline as photos.
// pdf.js is only downloaded when a PDF is first chosen. The legacy build supports older phones.
import { MAX_EDGE } from "./compress-image";

const QUALITY = 0.85;

export const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

async function loadPdfJs() {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}

/**
 * Opens the PDF and reports its page count, then renders pages one at a time (to keep memory low on phones).
 * Throws a teacher-friendly error for files it can't read.
 */
export async function pdfToImages(file: File, onCount: (pages: number) => void, onPage: (index: number, blob: Blob) => void) {
  const pdfjs = await loadPdfJs();
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  } catch (e) {
    const name = (e as { name?: string }).name;
    throw new Error(name === "PasswordException" ? `"${file.name}" is password-protected.` : `"${file.name}" couldn't be read as a PDF.`, {
      cause: e,
    });
  }
  try {
    onCount(doc.numPages);
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: MAX_EDGE / Math.max(base.width, base.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const blob = await new Promise<Blob>((res, rej) =>
        canvas.toBlob((b) => (b ? res(b) : rej(new Error(`Couldn't prepare page ${i} of "${file.name}".`))), "image/jpeg", QUALITY),
      );
      page.cleanup();
      canvas.width = canvas.height = 0; // free the canvas memory straight away (Safari)
      onPage(i - 1, blob);
    }
  } finally {
    await doc.destroy();
  }
}
