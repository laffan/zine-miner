// @vitest-environment jsdom
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { buildEpub, type EpubFont } from "../src/epub/epub";
import { DEFAULT_BOOKLET, withDefaults } from "../src/booklet/settings";
import type { BookletSection } from "../src/booklet/layout";
import { SAMPLE_MD } from "./sample";

// A 1×1 PNG.
const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

function font(path: string): Uint8Array {
  return new Uint8Array(readFileSync(join(__dirname, "..", "public", "fonts", path)));
}

const sections: BookletSection[] = [
  {
    id: "s1",
    name: "First Blog",
    url: "https://first.example",
    entries: [
      {
        id: "a",
        title: "Pictures & <Links>",
        author: "Ada",
        date: "2024-03-05T00:00:00.000Z",
        url: "https://first.example/p/pictures",
        markdown: [
          "# A heading in the body",
          "",
          'Before the picture.\u0007 Control characters are dropped.',
          "",
          '![A small square](https://cdn.example/square.png "The caption")',
          "",
          "See [the next post](https://first.example/p/second?utm_source=x) and [a footnote](#missing) and [elsewhere](https://other.example/).",
          "",
          "Inline `code` here.",
        ].join("\n"),
      },
      { id: "b", title: "Second", author: "Ada", url: "https://first.example/p/second", markdown: SAMPLE_MD },
    ],
  },
  {
    id: "s2",
    name: "Other Blog",
    url: "https://other.example",
    entries: [
      {
        id: "c",
        title: "Missing picture",
        url: "https://other.example/x",
        markdown: "Text.\n\n![gone](https://cdn.example/not-downloaded.jpg)\n\nMore text.",
      },
    ],
  },
];

function build(overrides: Partial<typeof DEFAULT_BOOKLET> = {}, fonts: EpubFont[] = []) {
  const settings = withDefaults({ ...DEFAULT_BOOKLET, title: "Test Zine", subtitle: "Collected", contents: true, sourceDividers: true, ...overrides });
  return buildEpub({
    uuid: "0b6b2a4e-5c1d-4a35-9d7b-0a1b2c3d4e5f",
    title: "Test Zine",
    subtitle: "Collected",
    settings,
    sections,
    images: new Map([["https://cdn.example/square.png", { bytes: PNG, type: "image/png" as const }]]),
    fonts,
    families: fonts.length ? { body: "ZM Body", heading: "ZM Heading", bodyGeneric: "serif" } : { bodyGeneric: "serif" },
    modified: new Date("2026-12-10T12:00:00.123Z"),
  });
}

function text(files: Record<string, Uint8Array>, name: string): string {
  return new TextDecoder().decode(files[name]);
}

function parseXml(src: string): Document {
  const doc = new DOMParser().parseFromString(src, "application/xml");
  const err = doc.getElementsByTagName("parsererror")[0];
  if (err) throw new Error(err.textContent ?? "parse error");
  return doc;
}

describe("EPUB", () => {
  const archive = "Spectral";
  const fonts: EpubFont[] = [
    ...(["regular", "italic", "bold", "boldItalic"] as const).map((style) => ({
      family: "ZM Body",
      style,
      bytes: font(`spectral/${archive}-${style === "boldItalic" ? "BoldItalic" : style[0].toUpperCase() + style.slice(1)}.ttf`),
    })),
  ];
  const display = font("archivoblack/ArchivoBlack-Regular.ttf");
  fonts.push({ family: "ZM Heading", style: "bold", bytes: display }, { family: "ZM Heading", style: "regular", bytes: display });

  const out = build({}, fonts);
  if (process.env.ZM_EPUB_OUT) writeFileSync(process.env.ZM_EPUB_OUT, out.bytes);
  const files = unzipSync(out.bytes);
  const names = Object.keys(files);

  it("starts with an uncompressed mimetype entry with no extra field", () => {
    const b = out.bytes;
    expect(new TextDecoder().decode(b.slice(30, 38))).toBe("mimetype");
    expect(b[8] | (b[9] << 8)).toBe(0); // stored
    expect(b[28] | (b[29] << 8)).toBe(0); // extra field length
    expect(text(files, "mimetype")).toBe("application/epub+zip");
    expect(names[0]).toBe("mimetype");
  });

  it("writes well-formed XML everywhere", () => {
    for (const n of names.filter((x) => /\.(xhtml|opf|ncx|xml)$/.test(x))) expect(() => parseXml(text(files, n)), n).not.toThrow();
  });

  it("lists every file in the package and orders the spine like the list", () => {
    const opf = parseXml(text(files, "OEBPS/content.opf"));
    const hrefs = Array.from(opf.getElementsByTagName("item")).map((i) => i.getAttribute("href"));
    for (const n of names.filter((x) => x.startsWith("OEBPS/") && x !== "OEBPS/content.opf")) expect(hrefs).toContain(n.slice(6));
    const spine = Array.from(opf.getElementsByTagName("itemref")).map((i) => i.getAttribute("idref"));
    expect(spine).toEqual(["titlepage", "nav", "s1", "p1", "p2", "s2", "p3"]);
    expect(opf.getElementsByTagName("dc:creator")[0].textContent).toBe("Ada");
    expect(text(files, "OEBPS/content.opf")).toContain('<meta property="dcterms:modified">2026-12-10T12:00:00Z</meta>');
    expect(out.chapters).toBe(3);
    expect(out.pictures).toBe(1);
  });

  it("turns the Markdown into a chapter with pictures, captions and links inside the book", () => {
    const p1 = text(files, "OEBPS/p1.xhtml");
    const doc = parseXml(p1);
    expect(doc.getElementsByTagName("h1")[0].textContent).toBe("Pictures & <Links>");
    expect(doc.getElementsByTagName("h2")[0].textContent).toBe("A heading in the body");
    expect(p1).not.toContain("\u0007");
    const fig = doc.getElementsByTagName("figure")[0];
    expect(fig.getElementsByTagName("img")[0].getAttribute("src")).toBe("images/i1.png");
    expect(fig.getElementsByTagName("figcaption")[0].textContent).toBe("The caption");
    const links = Array.from(doc.getElementsByTagName("a")).map((a) => a.getAttribute("href"));
    expect(links).toEqual(["p2.xhtml", "https://other.example/"]);
    expect(doc.documentElement.textContent).toContain("a footnote");
    expect(doc.getElementsByClassName("byline")[0].textContent).toMatch(/^Ada · .*2024 · First Blog$/);
    expect(files["OEBPS/images/i1.png"]).toEqual(PNG);
  });

  it("drops pictures that weren't downloaded", () => {
    const p3 = parseXml(text(files, "OEBPS/p3.xhtml"));
    expect(p3.getElementsByTagName("img")).toHaveLength(0);
    expect(Array.from(p3.getElementsByTagName("p")).filter((p) => !p.getAttribute("class")).map((p) => p.textContent)).toEqual(["Text.", "More text."]);
  });

  it("nests posts under their sources in both tables of contents", () => {
    const nav = parseXml(text(files, "OEBPS/nav.xhtml"));
    const top = nav.querySelector("nav > ol")!;
    expect(Array.from(top.children).map((li) => li.firstElementChild!.textContent)).toEqual(["First Blog", "Other Blog"]);
    expect(Array.from(nav.querySelectorAll("nav[*|type='toc'] a")).map((a) => a.getAttribute("href"))).toEqual([
      "s1.xhtml",
      "p1.xhtml",
      "p2.xhtml",
      "s2.xhtml",
      "p3.xhtml",
    ]);
    const ncx = parseXml(text(files, "OEBPS/toc.ncx"));
    expect(Array.from(ncx.getElementsByTagName("navPoint")).map((n) => n.getAttribute("playOrder"))).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("embeds each font file once and declares it in the stylesheet", () => {
    const fontFiles = names.filter((n) => n.startsWith("OEBPS/fonts/"));
    expect(fontFiles).toHaveLength(5);
    const css = text(files, "OEBPS/style.css");
    expect(css.match(/@font-face/g)).toHaveLength(6);
    expect(css).toContain('font-family: "ZM Body", serif');
    expect(css).toContain("hyphens: auto");
  });

  it("follows the booklet settings that apply to an e-book", () => {
    const plainOut = build({ cover: false, contents: false, sourceDividers: false, images: "none", hyphenate: false, bylines: false });
    if (process.env.ZM_EPUB_OUT) writeFileSync(process.env.ZM_EPUB_OUT.replace(/\.epub$/, "-plain.epub"), plainOut.bytes);
    const plain = unzipSync(plainOut.bytes);
    const opf = parseXml(text(plain, "OEBPS/content.opf"));
    const spine = Array.from(opf.getElementsByTagName("itemref")).map((i) => [i.getAttribute("idref"), i.getAttribute("linear")]);
    expect(spine).toEqual([
      ["nav", "no"],
      ["p1", null],
      ["p2", null],
      ["p3", null],
    ]);
    expect(Object.keys(plain).some((n) => n.includes("images/"))).toBe(false);
    expect(text(plain, "OEBPS/p1.xhtml")).not.toContain("byline");
    expect(text(plain, "OEBPS/style.css")).toContain("hyphens: manual");
    // Without divider pages, two sources still group their posts in the contents.
    const nav = parseXml(text(plain, "OEBPS/nav.xhtml"));
    expect(nav.querySelector("nav > ol > li > span")?.textContent).toBe("First Blog");
  });
});
