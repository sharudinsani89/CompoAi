import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { classInitials } from "../web/src/components/ClassIcon";
import { csvRows, pickNames, readRosterFile, xlsxRows } from "../web/src/lib/roster";

/** Builds a tiny zip (deflated entries) so the reader can be tested without Excel. */
function zip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const data = deflateRawSync(enc.encode(text));
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let p = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

const workbook = (sheet: string, shared: string[]) =>
  zip({
    "xl/workbook.xml": `<workbook><sheets><sheet name="Class" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
  });

describe("roster reader", () => {
  it("reads the Name column of an .xlsx file, after a heading row", async () => {
    const book = workbook(
      `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
       <row r="2"><c r="A2"><v>1</v></c><c r="B2" t="s"><v>2</v></c></row>
       <row r="3"><c r="A3"><v>2</v></c><c r="B3" t="inlineStr"><is><t>Bea &amp; Lim</t></is></c></row>
       <row r="4"><c r="A4"><v>3</v></c></row>`,
      ["No.", "Student Name", "Ali Tan"],
    );
    expect(pickNames(await xlsxRows(book))).toEqual(["Ali Tan", "Bea & Lim"]);
    const file = new File([book as BlobPart], "class.xlsx");
    expect(await readRosterFile(file)).toEqual(["Ali Tan", "Bea & Lim"]);
  });

  it("joins First name and Last name columns", () => {
    expect(pickNames([["First Name", "Last Name"], ["Ali", "Tan"], ["Bea", "Lim"]])).toEqual(["Ali Tan", "Bea Lim"]);
  });

  it("uses the first text column when there is no heading, skipping numbers and repeats", () => {
    expect(pickNames([["1", "Ali Tan"], ["2", "Bea Lim"], ["3", "ali tan"], ["4", ""]])).toEqual(["Ali Tan", "Bea Lim"]);
  });

  it("reads CSV with quoted commas, and plain text lists", () => {
    expect(pickNames(csvRows('Name,Class\n"Tan, Ali",5A\nBea Lim,5A\n'))).toEqual(["Tan, Ali", "Bea Lim"]);
    expect(pickNames(csvRows("Ali Tan\r\nBea Lim\r\n\r\n"))).toEqual(["Ali Tan", "Bea Lim"]);
  });

  it("explains old .xls files", async () => {
    await expect(readRosterFile(new File(["x"], "old.xls"))).rejects.toThrow(/xlsx/);
  });
});

describe("class tile initials", () => {
  it("keeps short class codes and otherwise takes two initials", () => {
    expect(["5RP 2026", "6A (Yee Hui)", "6 Kindness", "Primary Five", "4B"].map(classInitials)).toEqual(["5RP", "6A", "6K", "PF", "4B"]);
  });
});
