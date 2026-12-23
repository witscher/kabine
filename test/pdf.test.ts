// The PDF writer: a file every reader opens (offsets, lengths), and names with letters beyond Latin.
import { describe, expect, it } from "vitest";
import { type Font, fitText, Pdf, textWidth } from "../src/pdf";

/** A font without shapes: every letter is as wide as half its size. */
const face = (letters: string): Font[number] => ({
  ttf: new Uint8Array([0, 1, 0, 0]),
  unitsPerEm: 1000,
  ascent: 800,
  descent: -200,
  box: [0, -200, 1000, 800],
  glyphs: new Map([...letters].map((l, i) => [l.codePointAt(0)!, i + 1])),
  widths: Array.from({ length: letters.length + 1 }, () => 500),
});
const latin = face("Yamur?… ");
const font: Font = [latin, face("ğ")];

describe("PDF", () => {
  it("every object stands where the table says, one page each", async () => {
    const pdf = new Pdf();
    pdf.addPage();
    pdf.text(40, 40, "Yağmur", { font, size: 10 });
    pdf.box(40, 50, 100, 20, { fill: 1, stroke: 0.5 });
    pdf.addPage();
    pdf.text(40, 40, "am", { font, size: 10, align: "right" });
    pdf.text(40, 800, "a", { font, size: 10 }, 0);
    const bytes = await pdf.build({ title: "Turnier (1)", lang: "de" });
    const file = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
    expect(file.startsWith("%PDF-1.5\n")).toBe(true);
    const at = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(file)![1]);
    const [, count, table] = /^xref\n0 (\d+)\n([\s\S]*?)trailer/.exec(file.slice(at))!;
    const entries = table!.match(/.{18} \n/g)!;
    expect(entries).toHaveLength(Number(count));
    entries.slice(1).forEach((e, i) => expect(file.slice(Number(e.slice(0, 10)))).toMatch(new RegExp(`^${i + 1} 0 obj\\n`)));
    for (const m of file.matchAll(/\/Length (\d+) [^\n]*>>\nstream\n/g)) expect(file.slice(m.index + m[0].length + Number(m[1])).startsWith("\nendstream")).toBe(true);
    expect(file).toContain("/Type /Pages /Count 2");
    // Both faces are in it, the title as UTF-16
    expect(file.match(/\/FontFile2/g)).toHaveLength(2);
    expect(file).toContain("/Title <FEFF005400750072006E0069006500720020002800310029>".toLowerCase().replace("/title <feff", "/Title <FEFF"));
  });

  it("letters a font lacks: without the accent, else a question mark; long names end with …", () => {
    expect(textWidth(font, "Yağmur", 10)).toBe(30);
    // á → a, Cyrillic → ?
    expect(textWidth(font, "áЖ", 10)).toBe(10);
    expect(fitText(font, "Yamur Yamur", 10, 30)).toBe("Yamur…");
    expect(fitText(font, "Yamur", 10, 30)).toBe("Yamur");
  });

  it("long text gets smaller first, never below the limit", async () => {
    const draw = (width: number) => {
      const pdf = new Pdf();
      pdf.addPage();
      pdf.text(0, 0, "Yamur Yam", { font, size: 10, min: 6, width });
      return (pdf as unknown as { pages: string[][] }).pages[0]![0]!;
    };
    expect(draw(100)).toContain(" 10 Tf");
    expect(draw(36)).toContain(" 8 Tf");
    expect(draw(18)).toContain(" 6 Tf");
  });
});
