/**
 * Tiny, dependency-free reader for .xlsx workbooks and .zip archives.
 * Uses the browser's built-in DecompressionStream, so nothing extra is installed.
 * Only reads cell values (no styles/formulas) — that is all the GST reports need.
 */

export type Cell = string | number | null;
export type Sheet = { name: string; rows: Cell[][] };

type ZipEntry = { name: string; method: number; compSize: number; offset: number };

function u16(b: Uint8Array, o: number) {
  return (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
}
function u32(b: Uint8Array, o: number) {
  return (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
}

function listZip(bytes: Uint8Array): ZipEntry[] {
  // End of central directory record: signature 0x06054b50, searched from the end.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (u32(bytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("This file is not a valid .xlsx / .zip file.");
  const count = u16(bytes, eocd + 10);
  let p = u32(bytes, eocd + 16);
  const dec = new TextDecoder();
  const out: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (u32(bytes, p) !== 0x02014b50) break;
    const method = u16(bytes, p + 10);
    const compSize = u32(bytes, p + 20);
    const nameLen = u16(bytes, p + 28);
    const extraLen = u16(bytes, p + 30);
    const commentLen = u16(bytes, p + 32);
    const local = u32(bytes, p + 42);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const lNameLen = u16(bytes, local + 26);
    const lExtraLen = u16(bytes, local + 28);
    out.push({ name, method, compSize, offset: local + 30 + lNameLen + lExtraLen });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Read every file in a zip archive as text, keyed by path. */
export async function readZipText(buf: ArrayBuffer, filter?: (name: string) => boolean): Promise<Map<string, string>> {
  const bytes = new Uint8Array(buf);
  const dec = new TextDecoder();
  const files = new Map<string, string>();
  for (const e of listZip(bytes)) {
    if (e.name.endsWith("/")) continue;
    if (filter && !filter(e.name)) continue;
    const raw = bytes.subarray(e.offset, e.offset + e.compSize);
    if (e.method === 0) files.set(e.name, dec.decode(raw));
    else if (e.method === 8) files.set(e.name, dec.decode(await inflate(raw)));
    else throw new Error(`Unsupported compression in ${e.name}`);
  }
  return files;
}

function decodeXml(s: string) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

function textOf(xml: string) {
  // Concatenate all <t>…</t> runs (handles rich text), skipping phonetic runs.
  const noPhonetic = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let s = "";
  for (const m of noPhonetic.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) s += m[1] ?? "";
  return decodeXml(s);
}

function attr(tag: string, name: string) {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1] ?? "") : null;
}

function colIndex(ref: string) {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Read all sheets of an .xlsx file. */
export async function readXlsx(buf: ArrayBuffer): Promise<Sheet[]> {
  const files = await readZipText(buf, (n) => n.startsWith("xl/") && n.endsWith(".xml") || n.endsWith(".rels"));
  const wb = files.get("xl/workbook.xml");
  if (!wb) throw new Error("This doesn't look like an Excel (.xlsx) file.");
  const rels = files.get("xl/_rels/workbook.xml.rels") ?? "";
  const relTarget = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id");
    const target = attr(m[0], "Target");
    if (id && target) relTarget.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  const shared: string[] = [];
  const sst = files.get("xl/sharedStrings.xml");
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1] ?? ""));

  const sheets: Sheet[] = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const name = attr(m[0], "name") ?? "Sheet";
    const rid = attr(m[0], "r:id");
    const path = rid ? relTarget.get(rid) : undefined;
    const xml = path ? files.get(path) : undefined;
    if (!xml) continue;
    const rows: Cell[][] = [];
    for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g)) {
      const rAttr = rm[1] ?? rm[3] ?? "";
      const rNum = Number(attr(`<row ${rAttr}>`, "r") ?? rows.length + 1);
      const row: Cell[] = [];
      for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const cAttr = `<c ${cm[1] ?? ""}>`;
        const ref = attr(cAttr, "r");
        const idx = ref ? colIndex(ref) : row.length;
        const t = attr(cAttr, "t");
        const inner = cm[2] ?? "";
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        let val: Cell = null;
        if (t === "s") val = v != null ? (shared[Number(v)] ?? null) : null;
        else if (t === "inlineStr") val = textOf(inner);
        else if (t === "str" || t === "e") val = v != null ? decodeXml(v) : null;
        else if (t === "b") val = v === "1" ? "TRUE" : "FALSE";
        else if (v != null && v !== "") val = Number(v);
        row[idx] = val;
      }
      for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
      rows[rNum - 1] = row;
    }
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    sheets.push({ name, rows });
  }
  return sheets;
}

/**
 * Read a .csv file into the same Sheet shape as readXlsx (one sheet).
 * Handles quoted fields with commas, doubled quotes ("") and line breaks inside quotes.
 * Numbers stay as text; the parsers turn them into numbers.
 */
export function readCsv(text: string, name = "CSV"): Sheet {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // drop a UTF-8 BOM
  // Most exports use commas; some use semicolons or tabs. Pick the one the header row uses most.
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const sep = [",", ";", "\t"].sort((a, b) => count(b) - count(a))[0] ?? ",";
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const endField = () => {
    const v = field.trim();
    row.push(v === "" ? null : v);
    field = "";
  };
  const endRow = () => {
    endField();
    if (row.some((c) => c !== null)) rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (ch === sep) endField();
    else if (ch === "\n") endRow();
    else if (ch !== "\r") field += ch;
    i++;
  }
  if (field !== "" || row.length) endRow();
  return { name, rows };
}
