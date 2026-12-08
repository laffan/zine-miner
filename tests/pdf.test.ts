import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { layoutBooklet } from "../src/booklet/layout";
import { renderPdf } from "../src/booklet/pdf";
import { DEFAULT_BOOKLET, type BookletSettings } from "../src/booklet/settings";
import { testFontBook } from "./fonts";
import { SAMPLE_MD, longPost } from "./sample";

const fonts = testFontBook(["spectral", "plexmono"]);

async function build(settings: Partial<BookletSettings>) {
  const s = { ...DEFAULT_BOOKLET, title: "A Test Booklet", subtitle: "Posts from two places", ...settings };
  const booklet = layoutBooklet({
    settings: s,
    fallbackTitle: "Test",
    sections: [
      { id: "s1", name: "First Source", url: "https://one.example.com", entries: [
        { id: "a", title: "Everything at once", url: "https://one.example.com/a", markdown: SAMPLE_MD, author: "A. Writer", date: "2024-03-05" },
        { id: "b", title: "A longer piece of writing with a title that wraps", url: "https://one.example.com/b", markdown: longPost(14) },
      ] },
      { id: "s2", name: "Second Source", url: "https://two.example.com", entries: [
        { id: "c", title: "Short one", url: "https://two.example.com/c", markdown: longPost(2) },
      ] },
    ],
    images: new Map(),
    fonts,
  });
  const out = await renderPdf(booklet, { settings: s, title: s.title, images: new Map() });
  return { booklet, ...out };
}

describe("pdf", () => {
  it("imposes a saddle-stitched booklet onto letter sheets", async () => {
    const { booklet, bytes, plan } = await build({ imposition: "saddle", sheetSize: "letter" });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(booklet.pages.length / 2);
    expect(doc.getPage(0).getSize()).toEqual({ width: 792, height: 612 });
    expect(plan.mode).toBe("saddle");
    // Subset fonts keep the file small.
    expect(bytes.length).toBeLessThan(400_000);
    if (process.env.ZM_PDF_OUT) writeFileSync(`${process.env.ZM_PDF_OUT}/saddle.pdf`, bytes);
  });

  it("prints pages in reading order", async () => {
    const { booklet, bytes } = await build({ imposition: "none", pageSize: "a5" });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(booklet.pages.length);
    if (process.env.ZM_PDF_OUT) writeFileSync(`${process.env.ZM_PDF_OUT}/pages.pdf`, bytes);
  });

  it("fits two quarter-letter spreads per side", async () => {
    const { bytes, plan } = await build({ imposition: "saddle", pageSize: "quarterLetter", sheetSize: "letter", fontSize: 8.5, cropMarks: true });
    expect(plan.rows).toBe(2);
    if (process.env.ZM_PDF_OUT) writeFileSync(`${process.env.ZM_PDF_OUT}/quarter.pdf`, bytes);
  });
});
