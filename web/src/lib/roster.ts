// Reads pupils' names from an Excel (.xlsx), CSV or text file, in the browser, with no library.
// An .xlsx file is a zip of XML parts: we read the first worksheet and its shared strings.

export class RosterError extends Error {}

/** Names from a file, in order. Throws RosterError with a teacher-friendly message. */
export async function readRosterFile(file: File): Promise<string[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xls")) throw new RosterError("This is an old Excel file (.xls). In Excel, choose File › Save As › .xlsx, then upload that.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const rows = isZip ? await xlsxRows(bytes) : csvRows(new TextDecoder().decode(bytes));
  const names = pickNames(rows);
  if (names.length === 0) throw new RosterError("No names found. Put one pupil's name per row, in the first column or under a 'Name' heading.");
  return names;
}

// ---------- choosing the name column ----------

const HEADER = /^(s\/?n|no\.?|index|class|reg(ister)?\s*no\.?|#)$/i;
const isNumberish = (s: string) => /^[\d\s.,/-]*$/.test(s);

/** Picks the names from a grid: a "Name" column if there is a heading row, else the first column of text. */
export function pickNames(rows: string[][]): string[] {
  const clean = rows.map((r) => r.map((c) => c.replace(/\s+/g, " ").trim()));
  // A heading row in the first five rows: "Name", "Student name", "Full name", or First/Last name columns.
  for (let h = 0; h < Math.min(5, clean.length); h++) {
    const heads = clean[h].map((c) => c.toLowerCase());
    const first = heads.findIndex((c) => /^(first|given)\s*name$/.test(c));
    const last = heads.findIndex((c) => /^(last|family|sur)\s*name$|^surname$/.test(c));
    const body = clean.slice(h + 1);
    if (first >= 0 && last >= 0) return uniq(body.map((r) => [r[first], r[last]].filter(Boolean).join(" ")));
    const exact = heads.findIndex((c) => /^(full\s*name|name|student'?s?\s*name|pupil'?s?\s*name|student|pupil)$/.test(c));
    const loose = exact >= 0 ? exact : heads.findIndex((c) => /name/.test(c));
    if (loose >= 0) return uniq(body.map((r) => r[loose] ?? ""));
  }
  // No heading: the first column that is mostly text, skipping a heading-like first cell.
  const width = Math.max(0, ...clean.map((r) => r.length));
  for (let col = 0; col < width; col++) {
    const cells = clean.map((r) => r[col] ?? "").filter(Boolean);
    const text = cells.filter((c) => !isNumberish(c));
    if (text.length >= Math.max(1, cells.length / 2)) {
      return uniq(clean.map((r) => r[col] ?? "").filter((c, i) => !(i === 0 && HEADER.test(c))));
    }
  }
  return [];
}

function uniq(list: string[]) {
  const seen = new Set<string>();
  return list.filter((n) => {
    if (!n || isNumberish(n) || seen.has(n.toLowerCase())) return false;
    seen.add(n.toLowerCase());
    return true;
  });
}

// ---------- CSV / text ----------

export function csvRows(text: string): string[][] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const sep = lines.some((l) => l.includes("\t")) ? "\t" : lines.some((l) => l.includes(";")) && !lines.some((l) => l.includes(",")) ? ";" : ",";
  return lines.filter((l) => l.trim()).map((l) => splitCsvLine(l, sep));
}

function splitCsvLine(line: string, sep: string) {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

// ---------- XLSX ----------

const decodeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (named[e.toLowerCase()]) return named[e.toLowerCase()];
    return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });

/** All text in the <t> elements of an XML fragment (rich text has several runs). */
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join("");
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

export async function xlsxRows(bytes: Uint8Array): Promise<string[][]> {
  const zip = await unzip(bytes);
  const read = (path: string) => (zip.has(path) ? zip.get(path)!() : Promise.resolve(""));
  // The first sheet in the workbook's order, found through the workbook's relationships.
  let sheetPath = "xl/worksheets/sheet1.xml";
  const workbook = await read("xl/workbook.xml");
  const firstSheet = workbook.match(/<sheet\s[^>]*>/)?.[0];
  const rid = firstSheet && (attr(firstSheet, "r:id") ?? attr(firstSheet, "id"));
  if (rid) {
    const rels = await read("xl/_rels/workbook.xml.rels");
    const rel = [...rels.matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((t) => attr(t, "Id") === rid);
    const target = rel && attr(rel, "Target");
    if (target) sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
  }
  if (!zip.has(sheetPath)) sheetPath = [...zip.keys()].filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k)).sort()[0] ?? "";
  if (!sheetPath) throw new RosterError("This Excel file has no worksheet.");

  const shared = [...(await read("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const sheet = await read(sheetPath);
  const rows: string[][] = [];
  for (const row of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const cell of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1];
      const inner = cell[2] ?? "";
      const ref = attrs.match(/\sr="([A-Z]+)\d+"/)?.[1];
      const col = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length;
      const type = attrs.match(/\st="([^"]+)"/)?.[1];
      const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const value = type === "s" ? (shared[Number(v)] ?? "") : type === "inlineStr" ? textOf(inner) : decodeXml(v ?? "");
      cells[col] = value;
    }
    rows.push(Array.from(cells, (c) => c ?? ""));
  }
  return rows;
}

/** Minimal zip reader: entry name → lazy text reader. Supports stored and deflated entries. */
async function unzip(bytes: Uint8Array): Promise<Map<string, () => Promise<string>>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new RosterError("This file isn't a readable Excel file. Save it as .xlsx or .csv and try again.");
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const entries = new Map<string, () => Promise<string>>();
  const utf8 = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    entries.set(name, async () => {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = bytes.subarray(start, start + size);
      if (method === 0) return utf8.decode(data);
      if (method !== 8) throw new RosterError("This Excel file uses a format we can't read. Save it as .xlsx or .csv and try again.");
      const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Response(stream).text();
    });
  }
  return entries;
}
