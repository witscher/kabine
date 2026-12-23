// A small PDF writer: text in the app's own fonts, lines and boxes on A4 pages. Everything happens on the device, no
// library. The fonts are embedded, so names look the same on every printer and can be searched and copied.

/** A4 in points */
export const A4 = { width: 595.28, height: 841.89 };

interface Face {
  /** The font as it goes into the file (TrueType) */
  ttf: Uint8Array;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  box: number[];
  glyphs: Map<number, number>;
  widths: number[];
}

/** One look: the first face that has a letter draws it (Latin, then extended Latin such as ğ, ł or č). */
export type Font = Face[];

async function pipe(bytes: Uint8Array, through: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes as unknown as ArrayBuffer]).stream().pipeThrough(through)).arrayBuffer());
}

/** Unpacks a WOFF 1.0 file (tables compressed one by one) into the TrueType font inside and reads what a PDF needs. */
export async function readWoff(file: ArrayBuffer): Promise<Face> {
  const view = new DataView(file);
  if (view.getUint32(0) !== 0x774f4646) throw new Error("Not a WOFF font");
  const count = view.getUint16(12);
  const tables = await Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const at = 44 + i * 20;
      const [offset, packed, length] = [view.getUint32(at + 4), view.getUint32(at + 8), view.getUint32(at + 12)];
      const raw = new Uint8Array(file, offset, packed);
      return { tag: view.getUint32(at), sum: view.getUint32(at + 16), data: packed < length ? await pipe(raw, new DecompressionStream("deflate")) : raw };
    }),
  );
  const name = (tag: number) => String.fromCharCode(tag >>> 24, (tag >> 16) & 255, (tag >> 8) & 255, tag & 255);
  const padded = (n: number) => (n + 3) & ~3;
  const ttf = new Uint8Array(tables.reduce((n, tb) => n + padded(tb.data.length), 12 + count * 16));
  const out = new DataView(ttf.buffer);
  const power = Math.floor(Math.log2(count));
  out.setUint32(0, view.getUint32(4));
  out.setUint16(4, count);
  out.setUint16(6, 2 ** power * 16);
  out.setUint16(8, power);
  out.setUint16(10, count * 16 - 2 ** power * 16);
  let end = 12 + count * 16;
  tables.forEach((tb, i) => {
    const at = 12 + i * 16;
    out.setUint32(at, tb.tag);
    out.setUint32(at + 4, tb.sum);
    out.setUint32(at + 8, end);
    out.setUint32(at + 12, tb.data.length);
    ttf.set(tb.data, end);
    end += padded(tb.data.length);
  });
  const table = (tag: string) => {
    const { data } = tables.find((tb) => name(tb.tag) === tag)!;
    return new DataView(data.buffer, data.byteOffset, data.byteLength);
  };
  const head = table("head");
  const hhea = table("hhea");
  const hmtx = table("hmtx");
  const metrics = hhea.getUint16(34);
  return {
    ttf,
    unitsPerEm: head.getUint16(18),
    ascent: hhea.getInt16(4),
    descent: hhea.getInt16(6),
    box: [36, 38, 40, 42].map((at) => head.getInt16(at)),
    glyphs: readCmap(table("cmap")),
    widths: Array.from({ length: table("maxp").getUint16(4) }, (_, i) => hmtx.getUint16(Math.min(i, metrics - 1) * 4)),
  };
}

/** Letters to glyphs, from the usual table for the Basic Multilingual Plane (format 4). */
function readCmap(cmap: DataView): Map<number, number> {
  const out = new Map<number, number>();
  for (let i = 0; i < cmap.getUint16(2); i++) {
    const sub = cmap.getUint32(8 + i * 8);
    if (cmap.getUint16(sub) !== 4) continue;
    const segments = cmap.getUint16(sub + 6) / 2;
    const [ends, starts] = [sub + 14, sub + 16 + segments * 2];
    const [deltas, offsets] = [starts + segments * 2, starts + segments * 4];
    for (let s = 0; s < segments; s++) {
      const [first, last] = [cmap.getUint16(starts + s * 2), cmap.getUint16(ends + s * 2)];
      const [delta, offset] = [cmap.getUint16(deltas + s * 2), cmap.getUint16(offsets + s * 2)];
      for (let code = first; code <= last && code < 0xffff; code++) {
        const stored = offset ? cmap.getUint16(offsets + s * 2 + offset + (code - first) * 2) : code;
        const glyph = offset && !stored ? 0 : (stored + delta) & 0xffff;
        if (glyph) out.set(code, glyph);
      }
    }
    break;
  }
  return out;
}

const loaded = new Map<string, Promise<Face>>();

/** Loads the parts of a font once per visit; `urls`: WOFF files of the app itself. */
export function loadFont(...urls: string[]): Promise<Font> {
  return Promise.all(
    urls.map((url) => {
      const known = loaded.get(url);
      if (known) return known;
      const face = fetch(url).then(async (res) => {
        if (!res.ok) throw new Error(`Font ${res.status}`);
        return readWoff(await res.arrayBuffer());
      });
      loaded.set(url, face);
      face.catch(() => loaded.delete(url));
      return face;
    }),
  );
}

interface Run {
  face: Face;
  glyphs: { glyph: number; code: number }[];
}

/** Pieces of a text by the face that draws them. A letter no face has: without its accent, else a question mark. */
function runs(font: Font, text: string): Run[] {
  const out: Run[] = [];
  for (const letter of text.normalize("NFC")) {
    let hit: { face: Face; glyph: number } | null = null;
    for (const code of [letter.codePointAt(0)!, letter.normalize("NFD").codePointAt(0)!, 63]) {
      const face = font.find((f) => f.glyphs.has(code));
      if (face) {
        hit = { face, glyph: face.glyphs.get(code)! };
        break;
      }
    }
    if (!hit) continue;
    const last = out.at(-1);
    const run = last?.face === hit.face ? last : { face: hit.face, glyphs: [] };
    if (run !== last) out.push(run);
    run.glyphs.push({ glyph: hit.glyph, code: letter.codePointAt(0)! });
  }
  return out;
}

const widthOf = (r: Run, size: number) => (r.glyphs.reduce((n, g) => n + r.face.widths[g.glyph]!, 0) / r.face.unitsPerEm) * size;

export const textWidth = (font: Font, text: string, size: number): number => runs(font, text).reduce((n, r) => n + widthOf(r, size), 0);

/** Shortened with "…" to a width. */
export function fitText(font: Font, text: string, size: number, width: number): string {
  // A hair of tolerance: text made just as small as the width needs
  if (textWidth(font, text, size) <= width + 0.01) return text;
  const letters = [...text];
  while (letters.length && textWidth(font, `${letters.join("").trimEnd()}…`, size) > width) letters.pop();
  return `${letters.join("").trimEnd()}…`;
}

/** Grey from 0 (black) to 1 (white), or red, green, blue from 0 to 1. */
export type Colour = number | [number, number, number];

export interface TextStyle {
  font: Font;
  size: number;
  colour?: Colour;
  align?: "left" | "center" | "right";
  /** Longer text ends with "…" */
  width?: number;
  /** With `width`: longer text first gets smaller, down to this size */
  min?: number;
}

const num = (n: number) => String(Math.round(n * 100) / 100);
const hex = (n: number) => n.toString(16).padStart(4, "0");

/** Pages are drawn from the top left, y grows downwards and is the baseline for text. */
export class Pdf {
  private pages: string[][] = [];
  private faces = new Map<Face, { name: string; used: Map<number, number> }>();

  get pageCount(): number {
    return this.pages.length;
  }

  addPage(): void {
    this.pages.push([]);
  }

  private put(op: string, page = this.pages.length - 1): void {
    this.pages[page]!.push(op);
  }

  private colour(c: Colour, stroke = false): string {
    return typeof c === "number" ? `${num(c)} ${stroke ? "G" : "g"}` : `${c.map(num).join(" ")} ${stroke ? "RG" : "rg"}`;
  }

  /** `page`: a page further up, e.g. for page numbers at the end */
  text(x: number, y: number, text: string, style: TextStyle, page?: number): void {
    const { font, colour = 0, align = "left", width } = style;
    const size = width == null || style.min == null ? style.size : Math.min(style.size, Math.max(style.min, (style.size * width) / Math.max(1, textWidth(font, text, style.size))));
    const parts = runs(font, width == null ? text : fitText(font, text, size, width));
    const total = parts.reduce((n, r) => n + widthOf(r, size), 0);
    let at = align === "left" ? x : align === "right" ? x - total : x - total / 2;
    for (const r of parts) {
      let entry = this.faces.get(r.face);
      if (!entry) {
        entry = { name: `F${this.faces.size + 1}`, used: new Map() };
        this.faces.set(r.face, entry);
      }
      for (const g of r.glyphs) entry.used.set(g.glyph, g.code);
      this.put(`BT ${this.colour(colour)} /${entry.name} ${num(size)} Tf ${num(at)} ${num(A4.height - y)} Td <${r.glyphs.map((g) => hex(g.glyph)).join("")}> Tj ET`, page);
      at += widthOf(r, size);
    }
  }

  line(x1: number, y1: number, x2: number, y2: number, width = 0.5, colour: Colour = 0): void {
    this.put(`${this.colour(colour, true)} ${num(width)} w ${num(x1)} ${num(A4.height - y1)} m ${num(x2)} ${num(A4.height - y2)} l S`);
  }

  /** `y`: upper edge */
  box(x: number, y: number, width: number, height: number, style: { fill?: Colour; stroke?: Colour; line?: number }): void {
    const { fill, stroke, line = 0.5 } = style;
    this.put(
      [
        fill == null ? "" : this.colour(fill),
        stroke == null ? "" : `${this.colour(stroke, true)} ${num(line)} w`,
        `${num(x)} ${num(A4.height - y - height)} ${num(width)} ${num(height)} re ${fill != null && stroke != null ? "B" : fill != null ? "f" : "S"}`,
      ].join(" "),
    );
  }

  async build(info: { title: string; lang: string }): Promise<Uint8Array> {
    const encode = new TextEncoder();
    const objects: Uint8Array[][] = [];
    const add = (...parts: (string | Uint8Array)[]): number => objects.push(parts.map((p) => (typeof p === "string" ? encode.encode(p) : p)));
    const stream = async (data: Uint8Array, extra = "") => {
      const packed = await pipe(data, new CompressionStream("deflate"));
      return add(`<< /Length ${packed.length} /Filter /FlateDecode${extra} >>\nstream\n`, packed, "\nendstream");
    };
    const utf16 = (s: string) => `<FEFF${Array.from({ length: s.length }, (_, i) => hex(s.charCodeAt(i))).join("")}>`;

    const fonts: string[] = [];
    for (const [face, { name, used }] of this.faces) {
      const scale = (n: number) => Math.round((n * 1000) / face.unitsPerEm);
      const file = await stream(face.ttf, ` /Length1 ${face.ttf.length}`);
      const base = `KABINE+${name}`;
      const descriptor = add(
        `<< /Type /FontDescriptor /FontName /${base} /Flags 32 /FontBBox [${face.box.map(scale).join(" ")}] /ItalicAngle 0 /Ascent ${scale(face.ascent)} /Descent ${scale(face.descent)} /CapHeight ${scale(face.ascent)} /StemV 80 /FontFile2 ${file} 0 R >>`,
      );
      const glyphs = [...used].sort((a, b) => a[0] - b[0]);
      const child = add(
        `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${base} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /CIDToGIDMap /Identity /W [${glyphs.map(([g]) => `${g} [${scale(face.widths[g]!)}]`).join(" ")}] >>`,
      );
      // At most 100 letters per block
      const blocks: string[] = [];
      for (let i = 0; i < glyphs.length; i += 100) {
        const part = glyphs.slice(i, i + 100);
        const code = (c: number) => Array.from({ length: String.fromCodePoint(c).length }, (_, k) => hex(String.fromCodePoint(c).charCodeAt(k))).join("");
        blocks.push(`${part.length} beginbfchar\n${part.map(([g, c]) => `<${hex(g)}> <${code(c)}>`).join("\n")}\nendbfchar`);
      }
      const unicode = await stream(
        encode.encode(
          `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${blocks.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`,
        ),
      );
      fonts.push(`/${name} ${add(`<< /Type /Font /Subtype /Type0 /BaseFont /${base} /Encoding /Identity-H /DescendantFonts [${child} 0 R] /ToUnicode ${unicode} 0 R >>`)} 0 R`);
    }
    const contents: number[] = [];
    for (const page of this.pages) contents.push(await stream(encode.encode(page.join("\n"))));
    const parent = objects.length + contents.length + 1;
    const kids = contents.map((c) =>
      add(`<< /Type /Page /Parent ${parent} 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Resources << /Font << ${fonts.join(" ")} >> >> /Contents ${c} 0 R >>`),
    );
    add(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] >>`);
    const root = add(`<< /Type /Catalog /Pages ${parent} 0 R /Lang (${info.lang.replace(/[^\w-]/g, "")}) /ViewerPreferences << /DisplayDocTitle true >> >>`);
    const about = add(`<< /Title ${utf16(info.title)} /Producer (Kabine) >>`);

    const chunks: Uint8Array[] = [new Uint8Array([...encode.encode("%PDF-1.5\n%"), 0xe2, 0xe3, 0xcf, 0xd3, 10])];
    let size = chunks[0]!.length;
    const push = (b: Uint8Array) => {
      chunks.push(b);
      size += b.length;
    };
    const starts = objects.map((parts, i) => {
      const start = size;
      push(encode.encode(`${i + 1} 0 obj\n`));
      parts.forEach(push);
      push(encode.encode("\nendobj\n"));
      return start;
    });
    const xref = size;
    push(
      encode.encode(
        `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((s) => `${String(s).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root ${root} 0 R /Info ${about} 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
      ),
    );
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}
