import { describe, expect, it } from "vitest";
import { parseBlocks } from "../src/booklet/blocks";
import { layoutBooklet, type Booklet, type LayoutInput } from "../src/booklet/layout";
import { DEFAULT_BOOKLET, pageDimensions, type BookletSettings } from "../src/booklet/settings";
import { testFontBook } from "./fonts";
import { SAMPLE_MD, longPost } from "./sample";

const fonts = testFontBook(["spectral", "plexmono", "abrilfatface"]);

function input(settings: Partial<BookletSettings>, posts: { id: string; md: string; title?: string }[][]): LayoutInput {
  return {
    settings: { ...DEFAULT_BOOKLET, title: "Test Booklet", ...settings },
    fallbackTitle: "Test",
    sections: posts.map((list, si) => ({
      id: `s${si}`,
      name: `Source ${si + 1}`,
      url: `https://source${si + 1}.example.com`,
      entries: list.map((p) => ({ id: p.id, title: p.title ?? `Post ${p.id}`, url: `https://x/${p.id}`, markdown: p.md, author: "A. Writer", date: "2024-03-05T00:00:00Z" })),
    })),
    images: new Map([["https://example.com/pic.jpg", { width: 1200, height: 800 }]]),
    fonts,
  };
}

function textBounds(b: Booklet, s: BookletSettings) {
  const { w, h } = pageDimensions(s);
  const problems: string[] = [];
  b.pages.forEach((p, i) => {
    const recto = i % 2 === 0;
    const left = recto ? s.margins.inner : s.margins.outer;
    const right = w - (recto ? s.margins.outer : s.margins.inner);
    for (const it of p.items) {
      if (it.t === "text" && p.kind !== "cover") {
        if (it.x < left - 0.5 - s.fontSize * 2) problems.push(`p${i + 1} text starts at ${it.x.toFixed(1)}: ${it.text}`);
        if (it.x + it.w > right + 0.5) problems.push(`p${i + 1} text ends at ${(it.x + it.w).toFixed(1)} > ${right}: ${it.text}`);
      }
      if (it.t === "text" && (it.y > h || it.y < 0)) problems.push(`p${i + 1} text off page: ${it.text}`);
      if (it.t === "image" && it.y + it.h > h - s.margins.bottom + 0.5) problems.push(`p${i + 1} image overflows`);
    }
  });
  return problems;
}

describe("markdown blocks", () => {
  it("parses every block kind", () => {
    const blocks = parseBlocks(SAMPLE_MD);
    const kinds = blocks.map((b) => b.kind);
    expect(kinds).toContain("code");
    expect(kinds).toContain("table");
    expect(kinds).toContain("hr");
    const img = blocks.find((b) => b.kind === "image");
    expect(img).toMatchObject({ url: "https://example.com/pic.jpg", caption: "The caption under the picture." });
    const items = blocks.filter((b) => b.kind === "para" && b.marker);
    expect(items.map((b) => (b as { marker?: string }).marker)).toEqual(["•", "•", "•", "1.", "2."]);
    const quote = blocks.filter((b) => b.kind === "para" && b.frame.quote === 1);
    expect(quote).toHaveLength(2);
  });

  it("splits a picture out of a paragraph", () => {
    const blocks = parseBlocks("Before ![x](http://a/b.png) after");
    expect(blocks.map((b) => b.kind)).toEqual(["para", "image", "para"]);
  });
});

describe("layout", () => {
  it("keeps text inside the margins and pads to a multiple of four", () => {
    const s = { ...DEFAULT_BOOKLET, title: "Test Booklet" };
    const b = layoutBooklet(input(s, [[{ id: "a", md: SAMPLE_MD }, { id: "b", md: longPost(30) }]]));
    expect(b.pages.length % 4).toBe(0);
    expect(textBounds(b, s)).toEqual([]);
    expect(b.pages[0].kind).toBe("cover");
    expect(b.pages[b.pages.length - 1].items).toHaveLength(0);
  });

  it("justifies full lines to the measure", () => {
    const s = { ...DEFAULT_BOOKLET, textAlign: "justify" as const, runningHeads: false, pageNumbers: "none" as const };
    const b = layoutBooklet(input(s, [[{ id: "a", md: longPost(12) }]]));
    const { w } = pageDimensions(s);
    const index = b.postPages.a + 1;
    const page = b.pages[index];
    const lines = new Map<number, { min: number; max: number }>();
    for (const it of page.items) {
      if (it.t !== "text") continue;
      const l = lines.get(it.y) ?? { min: Infinity, max: -Infinity };
      l.min = Math.min(l.min, it.x);
      l.max = Math.max(l.max, it.x + it.w);
      lines.set(it.y, l);
    }
    const right = w - (index % 2 === 0 ? s.margins.outer : s.margins.inner);
    const full = [...lines.values()].filter((l) => Math.abs(l.max - right) < 0.05);
    expect(full.length).toBeGreaterThan(lines.size * 0.6);
  });

  it("numbers the contents with the pages posts start on", () => {
    const s = { ...DEFAULT_BOOKLET, contents: true };
    const b = layoutBooklet(input(s, [[{ id: "a", md: longPost(20) }, { id: "b", md: longPost(5) }], [{ id: "c", md: "Short." }]]));
    const contents = b.pages.filter((p) => p.kind === "contents").flatMap((p) => p.items);
    const labels = contents.filter((i) => i.t === "text" && i.size === s.fontSize && /^\d+$/.test(i.text)).map((i) => (i as { text: string }).text);
    expect(labels).toEqual(["a", "b", "c"].map((id) => String(b.postPages[id] + 1)));
    expect(b.pages[b.postPages.a].opensPost).toBe(true);
  });

  it("starts posts on right-hand pages when asked", () => {
    const s = { ...DEFAULT_BOOKLET, postStart: "recto" as const };
    const b = layoutBooklet(input(s, [[{ id: "a", md: longPost(3) }, { id: "b", md: longPost(4) }, { id: "c", md: longPost(1) }]]));
    for (const id of ["a", "b", "c"]) expect(b.postPages[id] % 2).toBe(0);
  });

  it("survives silly settings", () => {
    const s = { ...DEFAULT_BOOKLET, pageSize: "custom" as const, customWidth: 100, customHeight: 120, fontSize: 30, margins: { top: 80, bottom: 80, inner: 60, outer: 60 } };
    const b = layoutBooklet(input(s, [[{ id: "a", md: SAMPLE_MD }]]));
    expect(b.pages.length).toBeGreaterThan(4);
  });

  it("uses one face for every style of a display typeface", () => {
    const s = { ...DEFAULT_BOOKLET, headingFont: "abrilfatface" };
    const b = layoutBooklet(input(s, [[{ id: "a", md: "## Heading\n\nText" }]]));
    const heading = b.pages.flatMap((p) => p.items).find((i) => i.t === "text" && i.text === "Heading");
    expect(heading && heading.t === "text" && heading.face.family).toBe("abrilfatface");
  });
});
