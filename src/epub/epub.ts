/**
 * The posts as an EPUB 3 e-book: one XHTML file per post (and per source title
 * page, title page and contents when those are on), the pictures that were
 * downloaded, optionally the booklet's typefaces, a stylesheet that follows
 * the booklet's type settings where they make sense on a reflowing screen,
 * and an EPUB 2 table of contents for older readers.
 *
 * Markdown is rendered with marked, sanitized, then moved into XHTML
 * documents and serialized as XML, so every file is well-formed.
 */
import { marked } from "marked";
import DOMPurify from "dompurify";
import { zipSync, type Zippable } from "fflate";
import type { BookletSettings } from "../booklet/settings";
import type { BookletSection } from "../booklet/layout";
import { formatDate } from "../booklet/layout";
import type { StyleKey } from "../booklet/fontList";
import { normalizeUrl } from "../discover/urls";

const XHTML = "http://www.w3.org/1999/xhtml";
const OPS = "http://www.idpf.org/2007/ops";
const XMLNS = "http://www.w3.org/2000/xmlns/";
const XML = "http://www.w3.org/XML/1998/namespace";

export interface EpubImage {
  bytes: Uint8Array;
  type: "image/jpeg" | "image/png";
}

export interface EpubFont {
  /** CSS family name the stylesheet uses. */
  family: string;
  style: StyleKey;
  bytes: Uint8Array;
}

export interface EpubInput {
  /** Stable across exports of the same project, so readers treat a new export as an update. */
  uuid: string;
  title: string;
  subtitle?: string;
  language?: string;
  settings: BookletSettings;
  sections: BookletSection[];
  /** Downloaded pictures by their original address. */
  images: Map<string, EpubImage>;
  fonts: EpubFont[];
  /** CSS family names per role; generic families are appended. */
  families: { body?: string; heading?: string; mono?: string; bodyGeneric?: "serif" | "sans-serif" };
  modified?: Date;
}

export interface EpubResult {
  bytes: Uint8Array;
  chapters: number;
  pictures: number;
}

interface SpineDoc {
  id: string;
  href: string;
  xhtml: string;
  linear?: boolean;
}

interface NavEntry {
  label: string;
  href?: string;
  children?: NavEntry[];
}

/** Characters XML 1.0 can't carry (C0 controls, lone surrogates, U+FFFE/U+FFFF). */
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function xmlText(s: string): string {
  return s.replace(XML_INVALID, "");
}

export function escapeXml(s: string): string {
  return xmlText(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fontExt(bytes: Uint8Array): { ext: string; type: string } {
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag === "OTTO") return { ext: "otf", type: "font/otf" };
  if (tag === "wOF2") return { ext: "woff2", type: "font/woff2" };
  if (tag === "wOFF") return { ext: "woff", type: "font/woff" };
  return { ext: "ttf", type: "font/ttf" };
}

const STYLE_CSS: Record<StyleKey, { weight: string; style: string }> = {
  regular: { weight: "normal", style: "normal" },
  bold: { weight: "bold", style: "normal" },
  italic: { weight: "normal", style: "italic" },
  boldItalic: { weight: "bold", style: "italic" },
};

function stack(name: string | undefined, generic: string): string {
  return name ? `"${name}", ${generic}` : generic;
}

export function stylesheet(s: BookletSettings, fonts: { family: string; style: StyleKey; href: string }[], families: EpubInput["families"]): string {
  const hs = Math.max(1, s.headingScale || 1.3);
  const ts = Math.max(1, s.titleScale || 2);
  const hyph = s.hyphenate ? "auto" : "manual";
  const space = Math.max(0, s.paragraphSpacing) * s.lineHeight;
  const body = stack(families.body, families.bodyGeneric ?? "serif");
  const heading = stack(families.heading ?? families.body, families.bodyGeneric ?? "serif");
  const mono = stack(families.mono, "monospace");
  const faces = fonts
    .map((f) => `@font-face { font-family: "${f.family}"; font-weight: ${STYLE_CSS[f.style].weight}; font-style: ${STYLE_CSS[f.style].style}; src: url("${f.href}"); }`)
    .join("\n");
  return `${faces}
body { font-family: ${body}; line-height: ${s.lineHeight}; text-align: ${s.textAlign === "justify" ? "justify" : "left"}; hyphens: ${hyph}; -webkit-hyphens: ${hyph}; -epub-hyphens: ${hyph}; adobe-hyphenate: ${s.hyphenate ? "auto" : "none"}; }
p { margin: 0 0 ${+space.toFixed(3)}em 0; text-indent: 0; orphans: 2; widows: 2; }
${s.indent > 0 ? `p + p { text-indent: ${s.indent}em; }\n` : ""}h1, h2, h3, h4, h5, h6 { font-family: ${heading}; font-weight: bold; text-align: left; line-height: 1.2; hyphens: manual; -webkit-hyphens: manual; -epub-hyphens: manual; margin: 1.2em 0 0.5em 0; page-break-after: avoid; break-after: avoid; }
h1.title { font-size: ${ts}em; margin: 0 0 0.4em 0; }
h2, h3 { font-size: ${hs}em; }
h4 { font-size: ${+(1 + (hs - 1) / 2).toFixed(3)}em; }
h5, h6 { font-size: 1em; }
.byline { font-style: italic; font-size: 0.9em; margin: 0 0 2em 0; text-align: left; }
figure { margin: 1em 0; text-align: center; text-indent: 0; page-break-inside: avoid; break-inside: avoid; }
img { max-width: 100%; height: auto; }
figure.half img { max-width: 50%; }
figcaption { font-style: italic; font-size: 0.85em; margin-top: 0.4em; text-align: center; }
blockquote { margin: 1em 0 1em 0.5em; padding-left: 0.9em; border-left: 1px solid #888; }
pre, code { font-family: ${mono}; font-size: 0.85em; }
pre { white-space: pre-wrap; text-align: left; hyphens: manual; -webkit-hyphens: manual; margin: 1em 0 1em 1em; }
ul, ol { margin: 0.5em 0 1em 0; padding-left: 1.5em; }
li > p { text-indent: 0; }
table { border-collapse: collapse; margin: 1em 0; font-size: 0.9em; }
th, td { border-bottom: 1px solid #999; padding: 0.2em 0.5em; text-align: left; vertical-align: top; }
hr { border: 0; border-top: 1px solid #999; width: 30%; margin: 1.5em auto; }
a { color: inherit; }
.titlepage, .divider { text-align: center; margin-top: 30%; }
.titlepage h1, .divider h1 { text-align: center; font-size: 2.2em; }
.subtitle { font-style: italic; font-size: 1.2em; text-align: center; }
nav ol { list-style: none; padding-left: 0; }
nav ol ol { padding-left: 1.2em; }
nav li { margin: 0.3em 0; text-indent: 0; }
`;
}

/** A blank XHTML document with the stylesheet linked; content goes into `body`. */
function xhtmlDoc(title: string, lang: string): { doc: XMLDocument; body: Element } {
  const doc = document.implementation.createDocument(XHTML, "html", null);
  const html = doc.documentElement;
  html.setAttributeNS(XMLNS, "xmlns:epub", OPS);
  html.setAttribute("lang", lang);
  html.setAttributeNS(XML, "xml:lang", lang);
  const head = doc.createElementNS(XHTML, "head");
  const t = doc.createElementNS(XHTML, "title");
  t.textContent = xmlText(title);
  const link = doc.createElementNS(XHTML, "link");
  link.setAttribute("rel", "stylesheet");
  link.setAttribute("type", "text/css");
  link.setAttribute("href", "style.css");
  head.append(t, link);
  const body = doc.createElementNS(XHTML, "body");
  html.append(head, body);
  return { doc, body };
}

function serialize(doc: XMLDocument): string {
  return `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n${new XMLSerializer().serializeToString(doc)}\n`;
}

function el(doc: XMLDocument, tag: string, text?: string, attrs: Record<string, string> = {}): Element {
  const e = doc.createElementNS(XHTML, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "epub:type") e.setAttributeNS(OPS, "epub:type", v);
    else e.setAttribute(k, v);
  }
  if (text !== undefined) e.textContent = xmlText(text);
  return e;
}

function rename(node: Element, tag: string): Element {
  const next = node.ownerDocument.createElement(tag);
  for (const a of Array.from(node.attributes)) next.setAttribute(a.name, a.value);
  while (node.firstChild) next.appendChild(node.firstChild);
  node.replaceWith(next);
  return next;
}

interface BodyContext {
  settings: BookletSettings;
  postUrl: string;
  imageHref(url: string): string | null;
  postHref(url: string): string | null;
}

/** Post Markdown → a sanitized HTML fragment with pictures, headings and links fitted to the book. */
export function postBody(markdown: string, ctx: BodyContext): DocumentFragment {
  const html = marked.parse(xmlText(markdown), { async: false, gfm: true }) as string;
  const frag = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "iframe", "object", "embed", "video", "audio", "source", "svg", "math", "picture"],
    FORBID_ATTR: ["style", "class", "target", "srcset", "sizes", "loading", "align", "width", "height"],
  }) as DocumentFragment;

  // The post title is the file's h1; the body's own headings go one level down.
  for (const h of Array.from(frag.querySelectorAll("h1, h2, h3, h4, h5"))) rename(h, `h${Number(h.tagName[1]) + 1}`);

  for (const img of Array.from(frag.querySelectorAll("img"))) {
    const href = ctx.settings.images === "none" ? null : ctx.imageHref(img.getAttribute("src") ?? "");
    const parent = img.parentElement;
    if (!href) {
      img.remove();
      if (parent?.tagName === "P" && !parent.textContent?.trim() && !parent.children.length) parent.remove();
      continue;
    }
    const caption = (img.getAttribute("title") ?? "").trim();
    img.setAttribute("src", href);
    img.setAttribute("alt", img.getAttribute("alt") ?? "");
    img.removeAttribute("title");
    const alone = parent?.tagName === "P" && parent.childNodes.length > 0 && Array.from(parent.childNodes).every((n) => n === img || (n.nodeType === 3 && !n.textContent?.trim()));
    if (alone && parent) {
      const fig = img.ownerDocument.createElement("figure");
      fig.setAttribute("class", ctx.settings.images === "half" ? "half" : "full");
      fig.appendChild(img);
      if (caption && ctx.settings.captions) {
        const fc = img.ownerDocument.createElement("figcaption");
        fc.textContent = caption;
        fig.appendChild(fc);
      }
      parent.replaceWith(fig);
    }
  }

  const ids = new Set<string>();
  for (const e of Array.from(frag.querySelectorAll("[id]"))) {
    if (ids.has(e.id)) e.removeAttribute("id");
    else ids.add(e.id);
  }
  for (const a of Array.from(frag.querySelectorAll("a"))) {
    const raw = a.getAttribute("href");
    if (raw === null) continue;
    let keep: string | null = null;
    if (raw.startsWith("#")) {
      keep = ids.has(decodeURIComponent(raw.slice(1))) ? raw : null;
    } else {
      try {
        const u = new URL(raw, ctx.postUrl);
        if (u.protocol === "http:" || u.protocol === "https:") {
          const local = ctx.postHref(u.toString());
          keep = local ?? u.toString();
        } else if (u.protocol === "mailto:") {
          keep = u.toString();
        }
      } catch {
        keep = null;
      }
    }
    if (keep) {
      a.setAttribute("href", keep);
    } else {
      // A link the book can't follow keeps its text.
      a.replaceWith(...Array.from(a.childNodes));
    }
  }
  return frag;
}

function navList(doc: XMLDocument, entries: NavEntry[]): Element {
  const ol = el(doc, "ol");
  for (const e of entries) {
    const li = el(doc, "li");
    li.appendChild(e.href ? el(doc, "a", e.label, { href: e.href }) : el(doc, "span", e.label));
    if (e.children?.length) li.appendChild(navList(doc, e.children));
    ol.appendChild(li);
  }
  return ol;
}

function ncx(uuid: string, title: string, entries: NavEntry[]): string {
  // Entries that point at the same file (a source without its own page, and
  // its first post) must share a play order.
  const orders = new Map<string, number>();
  let ids = 0;
  let depth = 1;
  const points = (list: NavEntry[], level: number): string =>
    list
      .map((e) => {
        depth = Math.max(depth, level);
        const href = e.href ?? e.children?.find((c) => c.href)?.href ?? "";
        if (!orders.has(href)) orders.set(href, orders.size + 1);
        const id = `np${++ids}`;
        return `<navPoint id="${id}" playOrder="${orders.get(href)}"><navLabel><text>${escapeXml(e.label)}</text></navLabel><content src="${escapeXml(href)}"/>${
          e.children?.length ? points(e.children, level + 1) : ""
        }</navPoint>`;
      })
      .join("\n");
  const map = points(entries, 1);
  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head>
<meta name="dtb:uid" content="urn:uuid:${escapeXml(uuid)}"/>
<meta name="dtb:depth" content="${depth}"/>
<meta name="dtb:totalPageCount" content="0"/>
<meta name="dtb:maxPageNumber" content="0"/>
</head>
<docTitle><text>${escapeXml(title)}</text></docTitle>
<navMap>
${map}
</navMap>
</ncx>
`;
}

function creators(sections: BookletSection[]): string[] {
  const authors = [...new Set(sections.flatMap((s) => s.entries.map((e) => e.author?.trim() ?? "")).filter(Boolean))];
  if (authors.length && authors.length <= 3) return authors;
  return [...new Set(sections.filter((s) => s.entries.length).map((s) => s.name.trim()).filter(Boolean))];
}

export function buildEpub(input: EpubInput): EpubResult {
  const s = input.settings;
  const lang = input.language || "en";
  const title = xmlText(input.title.trim()) || "Untitled";
  const modified = (input.modified ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
  const multi = input.sections.filter((x) => x.entries.length).length > 1;

  const docs: SpineDoc[] = [];
  const manifest: string[] = [];
  const files: Zippable = {};
  const nav: NavEntry[] = [];

  // Every post gets its file name up front so links between posts can point inside the book.
  const postFiles = new Map<string, string>();
  let n = 0;
  for (const sec of input.sections) for (const e of sec.entries) {
    const key = normalizeUrl(e.url);
    const href = `p${++n}.xhtml`;
    if (key && !postFiles.has(key)) postFiles.set(key, href);
  }

  const imageFiles = new Map<string, string>();
  const imageHref = (url: string): string | null => {
    const known = imageFiles.get(url);
    if (known) return known;
    const img = input.images.get(url);
    if (!img) return null;
    const href = `images/i${imageFiles.size + 1}.${img.type === "image/png" ? "png" : "jpg"}`;
    imageFiles.set(url, href);
    files[`OEBPS/${href}`] = [img.bytes, { level: 0 }];
    manifest.push(`<item id="img${imageFiles.size}" href="${href}" media-type="${img.type}"/>`);
    return href;
  };

  if (s.cover) {
    const { doc, body } = xhtmlDoc(title, lang);
    const sec = el(doc, "section", undefined, { "epub:type": "titlepage", class: "titlepage" });
    sec.appendChild(el(doc, "h1", title));
    if (input.subtitle?.trim()) sec.appendChild(el(doc, "p", input.subtitle.trim(), { class: "subtitle" }));
    body.appendChild(sec);
    docs.push({ id: "titlepage", href: "title.xhtml", xhtml: serialize(doc) });
  }
  const navIndex = docs.length;

  let p = 0;
  input.sections.forEach((sec, si) => {
    if (!sec.entries.length) return;
    const children: NavEntry[] = [];
    let sourceHref: string | undefined;
    if (s.sourceDividers) {
      const { doc, body } = xhtmlDoc(sec.name, lang);
      const div = el(doc, "section", undefined, { "epub:type": "part", class: "divider" });
      div.appendChild(el(doc, "h1", sec.name));
      body.appendChild(div);
      sourceHref = `s${si + 1}.xhtml`;
      docs.push({ id: `s${si + 1}`, href: sourceHref, xhtml: serialize(doc) });
    }
    for (const e of sec.entries) {
      const href = `p${++p}.xhtml`;
      const postTitle = e.title || e.url;
      const { doc, body } = xhtmlDoc(postTitle, lang);
      const art = el(doc, "section", undefined, { "epub:type": "chapter", class: "post" });
      art.appendChild(el(doc, "h1", postTitle, { class: "title" }));
      const by = s.bylines ? [e.author, formatDate(e.date), multi || !e.author ? sec.name : ""].filter((x) => x && x.trim()) : [];
      if (by.length) art.appendChild(el(doc, "p", by.join(" · "), { class: "byline" }));
      const frag = postBody(e.markdown, {
        settings: s,
        postUrl: e.url,
        imageHref,
        postHref: (url) => {
          const key = normalizeUrl(url);
          return key ? (postFiles.get(key) ?? null) : null;
        },
      });
      art.appendChild(doc.importNode(frag, true));
      body.appendChild(art);
      docs.push({ id: `p${p}`, href, xhtml: serialize(doc) });
      children.push({ label: xmlText(postTitle), href });
    }
    if (multi || s.sourceDividers) nav.push({ label: xmlText(sec.name), href: sourceHref, children });
    else nav.push(...children);
  });

  // The navigation document doubles as the visible contents page when that's on.
  {
    const { doc, body } = xhtmlDoc("Contents", lang);
    const toc = el(doc, "nav", undefined, { "epub:type": "toc", id: "toc" });
    toc.appendChild(el(doc, "h1", "Contents"));
    toc.appendChild(navList(doc, nav));
    body.appendChild(toc);
    const first = docs.find((d) => d.id.startsWith("p"));
    const marks = el(doc, "nav", undefined, { "epub:type": "landmarks", hidden: "hidden" });
    const ol = el(doc, "ol");
    ol.appendChild(el(doc, "li")).appendChild(el(doc, "a", "Contents", { "epub:type": "toc", href: "nav.xhtml#toc" }));
    if (first) ol.appendChild(el(doc, "li")).appendChild(el(doc, "a", "Start", { "epub:type": "bodymatter", href: first.href }));
    marks.appendChild(ol);
    body.appendChild(marks);
    docs.splice(navIndex, 0, { id: "nav", href: "nav.xhtml", xhtml: serialize(doc), linear: s.contents });
  }

  // Single-style display faces serve every style from one file; it's stored once.
  const fontHrefs = new Map<Uint8Array, string>();
  const fontFiles = input.fonts.map((f) => {
    let href = fontHrefs.get(f.bytes);
    if (!href) {
      const { ext, type } = fontExt(f.bytes);
      href = `fonts/${f.family.replace(/[^a-z0-9-]/gi, "")}-${f.style}.${ext}`;
      fontHrefs.set(f.bytes, href);
      files[`OEBPS/${href}`] = [f.bytes, { level: 6 }];
      manifest.push(`<item id="font${fontHrefs.size}" href="${href}" media-type="${type}"/>`);
    }
    return { family: f.family, style: f.style, href };
  });

  const enc = new TextEncoder();
  for (const d of docs) files[`OEBPS/${d.href}`] = [enc.encode(d.xhtml), { level: 9 }];
  files["OEBPS/style.css"] = [enc.encode(stylesheet(s, fontFiles, input.families)), { level: 9 }];
  files["OEBPS/toc.ncx"] = [enc.encode(ncx(input.uuid, title, nav)), { level: 9 }];

  const items = [
    ...docs.map((d) => `<item id="${d.id}" href="${d.href}" media-type="application/xhtml+xml"${d.id === "nav" ? ' properties="nav"' : ""}/>`),
    `<item id="css" href="style.css" media-type="text/css"/>`,
    `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
    ...manifest,
  ];
  const spine = docs.map((d) => `<itemref idref="${d.id}"${d.linear === false ? ' linear="no"' : ""}/>`);
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${escapeXml(lang)}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">urn:uuid:${escapeXml(input.uuid)}</dc:identifier>
<dc:title>${escapeXml(title)}</dc:title>
<dc:language>${escapeXml(lang)}</dc:language>
${creators(input.sections).map((c) => `<dc:creator>${escapeXml(c)}</dc:creator>`).join("\n")}
<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
${items.join("\n")}
</manifest>
<spine toc="ncx">
${spine.join("\n")}
</spine>
</package>
`;
  const container = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles>
<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
</rootfiles>
</container>
`;

  // The mimetype entry must come first and be stored uncompressed.
  const zip: Zippable = {
    mimetype: [enc.encode("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": [enc.encode(container), { level: 9 }],
    "OEBPS/content.opf": [enc.encode(opf), { level: 9 }],
    ...files,
  };
  return { bytes: zipSync(zip), chapters: p, pictures: imageFiles.size };
}
