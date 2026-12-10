/**
 * The booklet's page layout: posts in order → positioned text, pictures and
 * rules on numbered pages. The same pages feed the on-screen preview (SVG)
 * and the PDF, and every width is measured with the glyph advances pdf-lib
 * will use, so what the preview shows is what prints.
 *
 * Coordinates are PDF points from the page's top-left corner; text `y` is the
 * baseline.
 */
import { pageDimensions, type BookletSettings } from "./settings";
import type { FontBook, FontFace } from "./fonts";
import type { StyleKey } from "./fontList";
import { parseBlocks, type Block, type ParaBlock, type Run } from "./blocks";
import { hyphenPoints } from "./hyphenate";

export interface TextItem {
  t: "text";
  x: number;
  y: number;
  text: string;
  face: FontFace;
  size: number;
  /** Advance width of `text` at `size`. */
  w: number;
  color: string;
}

export interface ImageItem {
  t: "image";
  x: number;
  y: number;
  w: number;
  h: number;
  url: string;
}

export interface LineItem {
  t: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  color: string;
}

export type Item = TextItem | ImageItem | LineItem;

export type PageKind = "cover" | "contents" | "divider" | "post" | "blank";

export interface LaidPage {
  kind: PageKind;
  items: Item[];
  /** The post running on this page (for clicks in the preview). */
  postId?: string;
  postTitle?: string;
  /** A post's title sits at the top of this page: no running head. */
  opensPost?: boolean;
}

export interface BookletEntry {
  id: string;
  title: string;
  author?: string;
  date?: string;
  url: string;
  markdown: string;
}

export interface BookletSection {
  id: string;
  name: string;
  url: string;
  entries: BookletEntry[];
}

export interface LayoutInput {
  settings: BookletSettings;
  /** Cover title when the settings leave it empty. */
  fallbackTitle: string;
  sections: BookletSection[];
  /** Pixel sizes of the pictures that were downloaded; others are skipped. */
  images: Map<string, { width: number; height: number }>;
  fonts: FontBook;
}

export interface Booklet {
  width: number;
  height: number;
  pages: LaidPage[];
  /** Post id → index of the page its title is on. */
  postPages: Record<string, number>;
  warnings: string[];
}

// ---------------------------------------------------------------- words & lines

interface Piece {
  text: string;
  face: FontFace;
  size: number;
  w: number;
}

interface Word {
  pieces: Piece[];
  w: number;
  /** Width of the space after it (0 at the end of a paragraph). */
  space: number;
  /** A hard line break follows. */
  br?: boolean;
}

interface Line {
  words: Word[];
  w: number;
  /** Last line of the paragraph or before a hard break: never justified. */
  last: boolean;
}

type Align = "left" | "justify" | "center" | "right";

const EXPLICIT_BREAK = /[-–—/]/;
const URL_BREAK = /[-–—/._?&=#:]/;

class Typesetter {
  constructor(
    private fonts: FontBook,
    private hyphenate: boolean,
  ) {}

  measure(face: FontFace, size: number, text: string): number {
    return this.fonts.width(face, text) * size;
  }

  piece(face: FontFace, size: number, text: string): Piece {
    return { text, face, size, w: this.measure(face, size, text) };
  }

  /** Runs → words. `faceFor` picks the face of each run. */
  words(runs: Run[], size: number, faceFor: (r: Run) => FontFace, monoScale = 0.9): Word[] {
    const words: Word[] = [];
    let cur: Piece[] = [];
    const flush = (space: number) => {
      if (cur.length) {
        words.push({ pieces: cur, w: cur.reduce((a, p) => a + p.w, 0), space });
        cur = [];
      } else if (words.length && space > words[words.length - 1].space) {
        words[words.length - 1].space = space;
      }
    };
    for (const r of runs) {
      if (r.br) {
        flush(0);
        if (words.length) {
          words[words.length - 1].br = true;
          words[words.length - 1].space = 0;
        }
        continue;
      }
      const face = faceFor(r);
      const sz = r.mono ? size * monoScale : size;
      const text = this.fonts.sanitize(face, r.text.replace(/[\r\n\t]+/g, " "));
      for (const part of text.split(/( +)/)) {
        if (!part) continue;
        if (part[0] === " ") flush(this.measure(face, sz, " "));
        else cur.push(this.piece(face, sz, part));
      }
    }
    flush(0);
    if (words.length) words[words.length - 1].space = 0;
    return words;
  }

  private text(word: Word): string {
    return word.pieces.map((p) => p.text).join("");
  }

  /** Splits a word at a UTF-16 offset of its text; `hyphen` adds a hyphen to the head. */
  private splitAt(word: Word, offset: number, hyphen: boolean): { head: Word; tail: Word } {
    const head: Piece[] = [];
    const tail: Piece[] = [];
    let seen = 0;
    for (const p of word.pieces) {
      const end = seen + p.text.length;
      if (end <= offset) head.push(p);
      else if (seen >= offset) tail.push(p);
      else {
        head.push(this.piece(p.face, p.size, p.text.slice(0, offset - seen)));
        tail.push(this.piece(p.face, p.size, p.text.slice(offset - seen)));
      }
      seen = end;
    }
    if (hyphen && head.length) {
      const last = head[head.length - 1];
      head[head.length - 1] = this.piece(last.face, last.size, last.text + "-");
    }
    const sum = (ps: Piece[]) => ps.reduce((a, p) => a + p.w, 0);
    return {
      head: { pieces: head, w: sum(head), space: 0 },
      tail: { pieces: tail, w: sum(tail), space: word.space, br: word.br },
    };
  }

  /** The longest head of `word` (at a hyphen, slash, dash or hyphenation point) that fits `room`. */
  private splitToFit(word: Word, room: number, allowHyphen: boolean, alone: boolean): { head: Word; tail: Word } | null {
    const text = this.text(word);
    const urlish = alone || /[/@]|\.\w{2,}/.test(text);
    const pattern = urlish ? URL_BREAK : EXPLICIT_BREAK;
    const cands: { at: number; hyphen: boolean }[] = [];
    for (let i = 1; i < text.length - 1; i++) {
      if (pattern.test(text[i])) cands.push({ at: i + 1, hyphen: false });
    }
    if (allowHyphen) for (const at of hyphenPoints(text)) cands.push({ at, hyphen: true });
    cands.sort((a, b) => b.at - a.at);
    for (const c of cands) {
      if (c.at <= 0 || c.at >= text.length) continue;
      const parts = this.splitAt(word, c.at, c.hyphen);
      if (parts.head.w <= room + 0.01) return parts;
    }
    return null;
  }

  /** Character-level split for a word wider than a whole line. */
  private forceSplit(word: Word, avail: number): { head: Word; tail: Word | null } {
    const text = this.text(word);
    let lo = 1;
    let hi = text.length;
    // Binary search on the prefix length that fits.
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (this.splitAt(word, mid, false).head.w <= avail + 0.01) lo = mid;
      else hi = mid - 1;
    }
    // Don't cut a surrogate pair in half.
    if (lo < text.length && /[\udc00-\udfff]/.test(text[lo])) lo = Math.max(1, lo - 1);
    if (lo >= text.length) return { head: word, tail: null };
    return this.splitAt(word, lo, false);
  }

  breakLines(words: Word[], availAt: (line: number) => number, justify: boolean): Line[] {
    const lines: Line[] = [];
    let cur: Word[] = [];
    let w = 0;
    const finish = (last: boolean) => {
      lines.push({ words: cur, w, last });
      cur = [];
      w = 0;
    };
    let i = 0;
    let carry: Word | null = null;
    let guard = 0;
    while (carry || i < words.length) {
      if (++guard > 200_000) break;
      const word: Word = carry ?? words[i++];
      carry = null;
      const avail = availAt(lines.length);
      const lead = cur.length ? cur[cur.length - 1].space : 0;
      if (w + lead + word.w <= avail + 0.01) {
        cur.push(word);
        w += lead + word.w;
        if (word.br) finish(true);
        continue;
      }
      const room = avail - w - lead;
      const allowHyphen = this.hyphenate && (justify || w < avail * 0.75);
      const split = room > 0 ? this.splitToFit(word, room, allowHyphen, cur.length === 0) : null;
      if (split && split.head.w > 0) {
        cur.push(split.head);
        w += lead + split.head.w;
        finish(false);
        carry = split.tail;
        continue;
      }
      if (!cur.length) {
        const forced = this.forceSplit(word, avail);
        cur.push(forced.head);
        w += forced.head.w;
        if (forced.tail) {
          finish(false);
          carry = forced.tail;
        } else if (word.br) finish(true);
        continue;
      }
      finish(false);
      carry = word;
    }
    if (cur.length) finish(true);
    return lines;
  }
}

// ---------------------------------------------------------------- composer

const GRAY = "#8a8a8a";

function styleKey(bold?: boolean, italic?: boolean): StyleKey {
  return bold ? (italic ? "boldItalic" : "bold") : italic ? "italic" : "regular";
}

export function formatDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

class Composer {
  readonly W: number;
  readonly H: number;
  readonly pages: LaidPage[] = [];
  readonly postPages: Record<string, number> = {};
  readonly warnings: string[] = [];
  private page!: LaidPage;
  private y = 0;
  private pending = 0;
  private current: { id: string; title: string } | null = null;
  private ts: Typesetter;

  // Derived settings
  private size: number;
  private L: number;
  private top: number;
  private bottom: number;
  private inner: number;
  private outer: number;
  readonly textW: number;
  private ink: string;

  constructor(
    private s: BookletSettings,
    private fonts: FontBook,
    private images: Map<string, { width: number; height: number }>,
  ) {
    const { w, h } = pageDimensions(s);
    this.W = w;
    this.H = h;
    this.size = Math.min(48, Math.max(5, s.fontSize || 10));
    this.L = this.size * Math.min(3, Math.max(1, s.lineHeight || 1.4));
    let { top, bottom, inner, outer } = s.margins;
    // Margins that leave too little room are scaled back rather than looping forever.
    const minW = w * 0.35;
    if (w - inner - outer < minW) {
      const k = (w - minW) / Math.max(1, inner + outer);
      inner *= k;
      outer *= k;
    }
    const minH = h * 0.4;
    if (h - top - bottom < minH) {
      const k = (h - minH) / Math.max(1, top + bottom);
      top *= k;
      bottom *= k;
    }
    this.top = Math.max(0, top);
    this.bottom = h - Math.max(0, bottom);
    this.inner = Math.max(0, inner);
    this.outer = Math.max(0, outer);
    this.textW = w - this.inner - this.outer;
    this.ink = /^#[0-9a-f]{3,8}$/i.test(s.inkColor) ? s.inkColor : "#1a1a1a";
    this.ts = new Typesetter(fonts, s.hyphenate !== false);
  }

  // Faces
  body(st: StyleKey) {
    return this.fonts.face(this.s.bodyFont, st);
  }
  head(st: StyleKey) {
    return this.fonts.face(this.s.headingFont, st);
  }
  mono(st: StyleKey) {
    return this.fonts.face(this.s.monoFont, st);
  }

  private get left(): number {
    // Page 1 (index 0) is a right-hand page: its binding edge is on the left.
    return (this.pages.length - 1) % 2 === 0 ? this.inner : this.outer;
  }

  private atTop(): boolean {
    return this.y <= this.top + 0.5;
  }

  newPage(kind: PageKind): LaidPage {
    const p: LaidPage = { kind, items: [] };
    if (kind === "post" && this.current) {
      p.postId = this.current.id;
      p.postTitle = this.current.title;
    }
    this.pages.push(p);
    this.page = p;
    this.y = this.top;
    this.pending = 0;
    return p;
  }

  private gap(h: number): void {
    this.pending = Math.max(this.pending, h);
  }

  /** Applies the pending gap and starts a page if `h` doesn't fit below it. */
  private ensure(h: number): void {
    if (!this.atTop()) this.y += this.pending;
    this.pending = 0;
    if (this.y + h > this.bottom + 0.01 && !this.atTop()) this.newPage("post");
  }

  private baseline(yTop: number, lead: number, size: number, face: FontFace): number {
    const content = size * (face.ascent + face.descent);
    return yTop + (lead - content) / 2 + size * face.ascent;
  }

  private emitLine(line: Line, x0: number, baseline: number, avail: number, align: Align, color = this.ink): void {
    const gaps = line.words.length - 1;
    let x = x0;
    let extra = 0;
    if (align === "justify" && !line.last && gaps > 0) extra = Math.max(0, (avail - line.w) / gaps);
    else if (align === "center") x += (avail - line.w) / 2;
    else if (align === "right") x += avail - line.w;
    let cur: TextItem | null = null;
    line.words.forEach((word, wi) => {
      for (const p of word.pieces) {
        if (!p.text) continue;
        if (cur && extra === 0 && cur.face === p.face && cur.size === p.size && Math.abs(cur.x + cur.w - x) < 0.01) {
          cur.text += p.text;
          cur.w += p.w;
        } else {
          cur = { t: "text", x, y: baseline, text: p.text, face: p.face, size: p.size, w: p.w, color };
          this.page.items.push(cur);
        }
        x += p.w;
      }
      if (wi < gaps) {
        if (cur && extra === 0 && word.space > 0) {
          const c: TextItem = cur;
          c.text += " ";
          c.w += word.space;
        }
        x += word.space + extra;
      }
    });
  }

  private text(t: TextItem): void {
    this.page.items.push(t);
  }

  private line(x1: number, y1: number, x2: number, y2: number, width = 0.5, color = GRAY): void {
    this.page.items.push({ t: "line", x1, y1, x2, y2, width, color });
  }

  /** Lays out a set of lines, splitting across pages with widow/orphan control. */
  private placeLines(
    lines: Line[],
    o: {
      lead: number;
      size: number;
      face: FontFace;
      indent: number;
      firstIndent?: number;
      avail: (i: number) => number;
      align: Align;
      keepTogether?: boolean;
      orphans?: boolean;
      marker?: string;
      quote?: number;
      extendRule?: number;
      color?: string;
      onFirstLine?: () => void;
    },
  ): void {
    const { lead } = o;
    if (!lines.length) {
      if (!o.marker) return;
      lines = [{ words: [], w: 0, last: true }];
    }
    if (o.keepTogether) this.ensure(lines.length * lead);
    else this.ensure(Math.min(lines.length, o.orphans ? 2 : 1) * lead);
    let i = 0;
    while (i < lines.length) {
      const fit = Math.floor((this.bottom - this.y + 0.01) / lead);
      const remaining = lines.length - i;
      let take = Math.min(Math.max(fit, 0), remaining);
      if (take <= 0) {
        if (this.atTop()) take = 1; // a line taller than the page: place it anyway
        else {
          this.newPage("post");
          continue;
        }
      }
      if (take < remaining && o.orphans) {
        if (take < 2 && i === 0 && !this.atTop()) {
          this.newPage("post");
          continue;
        }
        if (remaining - take < 2 && take > 2) take -= 1;
      }
      const chunkTop = this.y;
      const left = this.left;
      for (let k = 0; k < take; k++) {
        const idx = i + k;
        const yTop = this.y + k * lead;
        const bl = this.baseline(yTop, lead, o.size, o.face);
        const x = left + o.indent + (idx === 0 ? o.firstIndent ?? 0 : 0);
        if (idx === 0) {
          o.onFirstLine?.();
          if (o.marker) {
            const mf = this.body("regular");
            const mk = this.fonts.sanitize(mf, o.marker) || "-";
            const mw = this.ts.measure(mf, o.size, mk);
            this.text({ t: "text", x: left + o.indent - mw - o.size * 0.45, y: bl, text: mk, face: mf, size: o.size, w: mw, color: o.color ?? this.ink });
          }
        }
        this.emitLine(lines[idx], x, bl, o.avail(idx), o.align, o.color);
      }
      this.y += take * lead;
      if (o.quote) {
        const end = i + take >= lines.length && o.extendRule ? this.y + o.extendRule + lead * 0.24 : this.y;
        for (let q = 0; q < o.quote; q++) {
          const rx = left + q * this.quoteIndent + this.size * 0.2;
          this.line(rx, chunkTop + lead * 0.12, rx, Math.min(end, this.bottom) - lead * 0.12, 0.75);
        }
      }
      i += take;
      if (i < lines.length) this.newPage("post");
    }
  }

  get quoteIndent(): number {
    return this.size * 1.3;
  }
  get listIndent(): number {
    return this.size * 1.5;
  }

  private frameIndent(f: { quote: number; list: number }): number {
    return f.quote * this.quoteIndent + f.list * this.listIndent;
  }

  // ------------------------------------------------------------ blocks

  private headingSize(level: number): number {
    const hs = Math.max(1, this.s.headingScale || 1.3);
    if (level <= 2) return this.size * hs;
    if (level === 3) return this.size * (1 + (hs - 1) / 2);
    return this.size;
  }

  private para(b: ParaBlock, prev: Block | undefined, next: Block | undefined): void {
    const isHeading = b.level > 0;
    const size = isHeading ? this.headingSize(b.level) : this.size;
    const lead = isHeading ? Math.max(size * 1.2, this.L) : this.L;
    const faceFor = (r: Run) =>
      r.mono ? this.mono(styleKey(r.bold, r.italic)) : isHeading ? this.head(styleKey(true, r.italic)) : this.body(styleKey(r.bold, r.italic));
    const indent = this.frameIndent(b.frame);
    const plainPrev = prev?.kind === "para" && prev.level === 0 && !prev.frame.list && !prev.frame.quote;
    const firstIndent =
      !isHeading && plainPrev && !b.frame.list && !b.frame.quote && this.s.indent > 0 ? this.s.indent * this.size : 0;
    const avail = (i: number) => this.textW - indent - (i === 0 ? firstIndent : 0);
    const justify = !isHeading && this.s.textAlign === "justify";
    const words = this.ts.words(b.runs, size, faceFor);
    const lines = this.ts.breakLines(words, avail, justify);

    if (isHeading) {
      this.gap(b.level <= 2 ? this.L * 1.2 : this.L * 0.9);
      // Keep the heading with at least two lines of what follows.
      this.ensure(lines.length * lead + this.L * 2.2);
    }
    const sameQuoteNext =
      !!b.frame.quote && !!next && next.kind !== "hr" && next.frame.quote >= b.frame.quote;
    const after = isHeading
      ? this.L * 0.35
      : b.tight && next?.kind === "para" && next.frame.list > 0
        ? this.L * 0.12
        : this.L * Math.max(0, this.s.paragraphSpacing);
    this.placeLines(lines, {
      lead,
      size,
      face: faceFor({ text: "" }),
      indent,
      firstIndent,
      avail,
      align: justify ? "justify" : "left",
      keepTogether: isHeading,
      orphans: !isHeading,
      marker: b.marker,
      quote: b.frame.quote,
      extendRule: sameQuoteNext ? after : 0,
    });
    this.gap(after);
  }

  private code(text: string, frame: { quote: number; list: number }): void {
    const size = this.size * 0.85;
    const lead = size * 1.4;
    const face = this.mono("regular");
    const indent = this.frameIndent(frame) + this.size * 1.1;
    const avail = this.textW - indent;
    const lines: Line[] = [];
    for (const raw of text.split("\n")) {
      const clean = this.fonts.sanitize(face, raw);
      const word: Word = { pieces: [this.ts.piece(face, size, clean || " ")], w: 0, space: 0 };
      word.w = word.pieces[0].w;
      lines.push(...this.ts.breakLines([word], () => avail, false));
    }
    this.gap(this.L * 0.4);
    const ruleX = () => this.left + this.frameIndent(frame) + this.size * 0.35;
    let startY = -1;
    let startPage: LaidPage | null = null;
    const closeRule = () => {
      if (startPage === this.page && startY >= 0) {
        const x = ruleX();
        this.line(x, startY + lead * 0.1, x, this.y - lead * 0.1, 1.5, "#cfcfcf");
      }
    };
    let i = 0;
    this.ensure(Math.min(2, lines.length) * lead);
    while (i < lines.length) {
      if (this.y + lead > this.bottom + 0.01 && !this.atTop()) {
        closeRule();
        this.newPage("post");
      }
      if (startPage !== this.page) {
        startPage = this.page;
        startY = this.y;
      }
      const bl = this.baseline(this.y, lead, size, face);
      this.emitLine(lines[i], this.left + indent, bl, avail, "left");
      this.y += lead;
      i++;
    }
    closeRule();
    this.gap(this.L * Math.max(0.5, this.s.paragraphSpacing));
  }

  private image(url: string, caption: string, frame: { quote: number; list: number }): void {
    if (this.s.images === "none") return;
    const dims = this.images.get(url);
    if (!dims) return;
    const indent = this.frameIndent(frame);
    const colW = this.textW - indent;
    const maxW = (this.s.images === "half" ? 0.55 : 1) * colW;
    const maxH = (this.bottom - this.top) * Math.min(1, Math.max(0.15, this.s.imageMaxHeight || 0.6));
    // Never enlarge past ~120 dpi: small pictures stay small rather than blurry.
    const naturalW = dims.width * 0.6;
    let w = Math.min(maxW, naturalW);
    let h = (w * dims.height) / dims.width;
    if (h > maxH) {
      h = maxH;
      w = (h * dims.width) / dims.height;
    }
    const capSize = this.size * 0.85;
    const capLead = capSize * 1.32;
    const capFace = this.body("italic");
    const capLines =
      this.s.captions && caption.trim()
        ? this.ts.breakLines(this.ts.words([{ text: caption, italic: true }], capSize, () => capFace), () => colW, false)
        : [];
    const capH = capLines.length ? capLines.length * capLead + capSize * 0.4 : 0;
    this.gap(this.L * 0.6);
    if (!this.atTop()) this.y += this.pending;
    this.pending = 0;
    let room = this.bottom - this.y;
    if (h + capH > room) {
      // Shrink to fit if that keeps most of it; otherwise it goes on the next page.
      const k = (room - capH) / h;
      if (k >= 0.7 && !this.atTop()) {
        h *= k;
        w *= k;
      } else if (!this.atTop()) {
        this.newPage("post");
        room = this.bottom - this.y;
      }
      if (h + capH > room) {
        const k2 = Math.max(0.1, (room - capH) / h);
        h *= k2;
        w *= k2;
      }
    }
    const x = this.left + indent + (colW - w) / 2;
    this.page.items.push({ t: "image", x, y: this.y, w, h, url });
    this.y += h;
    if (capLines.length) {
      this.y += capSize * 0.4;
      const align: Align = w < colW * 0.9 ? "center" : "left";
      for (const ln of capLines) {
        const bl = this.baseline(this.y, capLead, capSize, capFace);
        this.emitLine(ln, this.left + indent, bl, colW, align, this.ink);
        this.y += capLead;
      }
    }
    this.gap(this.L * 0.8);
  }

  private rule(): void {
    this.gap(this.L * 0.6);
    this.ensure(this.L);
    const cx = this.left + this.textW / 2;
    const half = this.textW * 0.12;
    const y = this.y + this.L / 2;
    this.line(cx - half, y, cx + half, y, 0.6);
    this.y += this.L;
    this.gap(this.L * 0.6);
  }

  private table(b: Extract<Block, { kind: "table" }>): void {
    const size = this.size * 0.82;
    const lead = size * 1.3;
    const padX = this.size * 0.35;
    const padY = size * 0.3;
    const indent = this.frameIndent(b.frame);
    const colW = this.textW - indent;
    const cols = Math.max(b.header.length, ...b.rows.map((r) => r.length));
    if (!cols) return;
    const faceFor = (bold: boolean) => (r: Run) =>
      r.mono ? this.mono(styleKey(r.bold || bold, r.italic)) : this.body(styleKey(r.bold || bold, r.italic));
    // Column widths in proportion to each column's longest single-line content.
    const natural = new Array(cols).fill(0);
    const all = [b.header, ...b.rows];
    all.forEach((row, ri) =>
      row.forEach((cell, ci) => {
        const words = this.ts.words(cell, size, faceFor(ri === 0));
        const w = words.reduce((a, wd) => a + wd.w + wd.space, 0);
        natural[ci] = Math.max(natural[ci], Math.min(w, colW), size * 2);
      }),
    );
    const total = natural.reduce((a, n) => a + n + padX * 2, 0);
    const widths =
      total <= colW
        ? natural.map((n) => n + padX * 2 + (colW - total) / cols)
        : natural.map((n) => Math.max(colW / cols / 2, ((n + padX * 2) / total) * colW));
    const scale = colW / widths.reduce((a, n) => a + n, 0);
    for (let i = 0; i < widths.length; i++) widths[i] *= scale;

    this.gap(this.L * 0.5);
    const drawRow = (row: Run[][], header: boolean) => {
      const cells = widths.map((cw, ci) => {
        const words = this.ts.words(row[ci] ?? [], size, faceFor(header));
        return this.ts.breakLines(words, () => cw - padX * 2, false);
      });
      const h = Math.max(1, ...cells.map((c) => c.length)) * lead + padY * 2;
      this.ensure(h);
      let x = this.left + indent;
      const face = this.body(header ? "bold" : "regular");
      cells.forEach((lines, ci) => {
        const a = b.align[ci];
        const align: Align = a === "center" ? "center" : a === "right" ? "right" : "left";
        lines.forEach((ln, li) => {
          const bl = this.baseline(this.y + padY + li * lead, lead, size, face);
          this.emitLine(ln, x + padX, bl, widths[ci] - padX * 2, align);
        });
        x += widths[ci];
      });
      this.y += h;
      const x0 = this.left + indent;
      this.line(x0, this.y, x0 + colW, this.y, header ? 0.8 : 0.35, header ? this.ink : GRAY);
    };
    this.ensure(lead * 2 + padY * 4);
    const x0 = this.left + indent;
    this.line(x0, this.y, x0 + colW, this.y, 0.8, this.ink);
    if (b.header.some((c) => c.length)) drawRow(b.header, true);
    for (const r of b.rows) drawRow(r, false);
    this.gap(this.L * Math.max(0.6, this.s.paragraphSpacing));
  }

  // ------------------------------------------------------------ posts

  private header(entry: BookletEntry, section: BookletSection, multiSource: boolean): void {
    const tSize = this.size * Math.max(1, this.s.titleScale || 2);
    const tLead = tSize * 1.16;
    const tFace = this.head("bold");
    const titleLines = this.ts.breakLines(
      this.ts.words([{ text: entry.title || entry.url, bold: true }], tSize, () => tFace),
      () => this.textW,
      false,
    );
    const bySize = this.size * 0.9;
    const byFace = this.body("italic");
    const parts = this.s.bylines
      ? [entry.author, formatDate(entry.date), multiSource || !entry.author ? section.name : ""].filter((p) => p && p.trim())
      : [];
    const byLines = parts.length
      ? this.ts.breakLines(this.ts.words([{ text: parts.join(" · "), italic: true }], bySize, () => byFace), () => this.textW, false)
      : [];
    const need = titleLines.length * tLead + byLines.length * this.L + this.L * 4;
    this.ensure(need);
    this.postPages[entry.id] = this.pages.length - 1;
    if (this.atTop()) this.page.opensPost = true;
    this.page.postId ??= entry.id;
    this.page.postTitle ??= entry.title;
    for (const ln of titleLines) {
      this.emitLine(ln, this.left, this.baseline(this.y, tLead, tSize, tFace), this.textW, "left");
      this.y += tLead;
    }
    if (byLines.length) {
      this.y += this.L * 0.25;
      for (const ln of byLines) {
        this.emitLine(ln, this.left, this.baseline(this.y, this.L, bySize, byFace), this.textW, "left");
        this.y += this.L;
      }
    }
    this.gap(this.L * 1.5);
  }

  post(entry: BookletEntry, section: BookletSection, multiSource: boolean): void {
    this.current = { id: entry.id, title: entry.title };
    const fresh = this.page.kind !== "post" || this.page.items.length > 0;
    if (this.s.postStart === "continue" && this.page.kind === "post") {
      this.gap(this.L * 2.5);
    } else if (fresh) {
      this.newPage("post");
    } else {
      this.page.postId = entry.id;
      this.page.postTitle = entry.title;
    }
    if (this.s.postStart === "recto" && (this.pages.length - 1) % 2 === 1) {
      // On a left-hand page: leave it blank and start on the next right-hand one.
      this.page.kind = "blank";
      this.page.postId = undefined;
      this.newPage("post");
    }
    this.header(entry, section, multiSource);
    const blocks = parseBlocks(entry.markdown);
    blocks.forEach((b, i) => {
      const prev = blocks[i - 1];
      const next = blocks[i + 1];
      switch (b.kind) {
        case "para":
          this.para(b, prev, next);
          break;
        case "code":
          this.code(b.text, b.frame);
          break;
        case "image":
          this.image(b.url, b.caption, b.frame);
          break;
        case "hr":
          this.rule();
          break;
        case "table":
          this.table(b);
          break;
      }
    });
  }

  // ------------------------------------------------------------ front matter

  private centered(text: string, size: number, face: FontFace, maxLines = 0): Line[] {
    const lines = this.ts.breakLines(this.ts.words([{ text }], size, () => face), () => this.textW, false);
    return maxLines && lines.length > maxLines ? lines.slice(0, maxLines) : lines;
  }

  cover(title: string, subtitle: string, sections: BookletSection[]): void {
    this.newPage("cover");
    const face = this.head("bold");
    let tSize = this.size * 3.2;
    let lines = this.centered(title, tSize, face);
    while (lines.length > 4 && tSize > this.size * 1.6) {
      tSize *= 0.88;
      lines = this.centered(title, tSize, face);
    }
    const tLead = tSize * 1.1;
    this.y = this.top + (this.bottom - this.top) * 0.22;
    for (const ln of lines) {
      this.emitLine(ln, this.left, this.baseline(this.y, tLead, tSize, face), this.textW, "center");
      this.y += tLead;
    }
    if (subtitle.trim()) {
      const sSize = this.size * 1.25;
      const sFace = this.body("italic");
      this.y += this.L * 0.8;
      for (const ln of this.centered(subtitle, sSize, sFace)) {
        this.emitLine(ln, this.left, this.baseline(this.y, sSize * 1.3, sSize, sFace), this.textW, "center");
        this.y += sSize * 1.3;
      }
    }
    const names = sections.map((s) => s.name).filter(Boolean);
    if (names.length) {
      const nSize = this.size * 0.95;
      const nFace = this.body("regular");
      const nLines = this.centered(names.join("  ·  "), nSize, nFace, 6);
      let y = this.bottom - nLines.length * this.L;
      for (const ln of nLines) {
        this.emitLine(ln, this.left, this.baseline(y, this.L, nSize, nFace), this.textW, "center");
        y += this.L;
      }
    }
  }

  divider(section: BookletSection): void {
    this.current = null;
    this.newPage("divider");
    const face = this.head("bold");
    const size = this.size * 2;
    const lead = size * 1.15;
    const lines = this.centered(section.name || host(section.url), size, face);
    this.y = this.top + (this.bottom - this.top) * 0.36;
    for (const ln of lines) {
      this.emitLine(ln, this.left, this.baseline(this.y, lead, size, face), this.textW, "center");
      this.y += lead;
    }
    const hFace = this.body("italic");
    this.y += this.L * 0.5;
    for (const ln of this.centered(host(section.url), this.size, hFace)) {
      this.emitLine(ln, this.left, this.baseline(this.y, this.L, this.size, hFace), this.textW, "center");
      this.y += this.L;
    }
  }

  contents(sections: BookletSection[], numbers: Record<string, number> | null): void {
    this.current = null;
    this.newPage("contents");
    const hSize = this.size * 1.5;
    const hFace = this.head("bold");
    const hLead = hSize * 1.2;
    const hl = this.centered("Contents", hSize, hFace);
    for (const ln of hl) {
      this.emitLine(ln, this.left, this.baseline(this.y, hLead, hSize, hFace), this.textW, "left");
      this.y += hLead;
    }
    this.y += this.L;
    const face = this.body("regular");
    const numFace = this.body("regular");
    const numW = this.ts.measure(numFace, this.size, "000");
    const dot = this.ts.measure(face, this.size, ". ");
    const multi = sections.filter((s) => s.entries.length).length > 1;
    const ensure = (h: number) => {
      if (this.y + h > this.bottom + 0.01) {
        this.newPage("contents");
      }
    };
    for (const sec of sections) {
      if (!sec.entries.length) continue;
      if (multi) {
        const sFace = this.body("bold");
        const sl = this.centered(sec.name || host(sec.url), this.size, sFace);
        ensure((sl.length + 1) * this.L + this.L * 0.6);
        if (this.y > this.top + 0.5) this.y += this.L * 0.6;
        for (const ln of sl) {
          this.emitLine(ln, this.left, this.baseline(this.y, this.L, this.size, sFace), this.textW, "left");
          this.y += this.L;
        }
        this.y += this.L * 0.15;
      }
      const indent = multi ? this.size * 1 : 0;
      for (const e of sec.entries) {
        const avail = this.textW - indent - numW - this.size * 1.2;
        const lines = this.ts.breakLines(this.ts.words([{ text: e.title || e.url }], this.size, () => face), () => avail, false);
        ensure(lines.length * this.L);
        const left = this.left;
        lines.forEach((ln, i) => {
          const bl = this.baseline(this.y, this.L, this.size, face);
          this.emitLine(ln, left + indent, bl, avail, "left");
          if (i === lines.length - 1) {
            const n = numbers?.[e.id];
            const label = n === undefined ? "" : String(n + 1);
            const lw = this.ts.measure(numFace, this.size, label);
            const nx = left + this.textW - lw;
            if (label) this.text({ t: "text", x: nx, y: bl, text: label, face: numFace, size: this.size, w: lw, color: this.ink });
            // Dot leaders between the title and its page number.
            const from = left + indent + ln.w + this.size * 0.6;
            const to = left + this.textW - numW - this.size * 0.4;
            const count = Math.floor((to - from) / dot);
            if (count >= 2) {
              const dots = ". ".repeat(count).trimEnd();
              const dw = this.ts.measure(face, this.size, dots);
              this.text({ t: "text", x: to - dw, y: bl, text: dots, face, size: this.size, w: dw, color: GRAY });
            }
          }
          this.y += this.L;
        });
        this.y += this.L * 0.2;
      }
    }
  }

  // ------------------------------------------------------------ finishing

  finish(bookletTitle: string): void {
    const s = this.s;
    if (s.imposition === "saddle") {
      const need = s.cover ? this.pages.length + 1 : this.pages.length;
      const target = Math.max(4, Math.ceil(need / 4) * 4);
      while (this.pages.length < target) this.newPage("blank");
    }
    const last = this.pages.length - 1;
    const size = this.size * 0.82;
    const fFace = this.body("regular");
    const hFace = this.body("italic");
    const footBl = this.H - (this.H - this.bottom) * 0.5 + size * 0.35;
    const headBl = Math.min(this.top * 0.55 + size * 0.35, this.top - size * 1.1);
    this.pages.forEach((p, i) => {
      if (p.kind === "post" && p.items.length === 0) p.kind = "blank";
      const numbered = p.kind === "post" || p.kind === "contents";
      if (!numbered || (s.imposition === "saddle" && s.cover && i === last)) return;
      const recto = i % 2 === 0;
      const left = recto ? this.inner : this.outer;
      const right = left + this.textW;
      if (s.pageNumbers !== "none") {
        const label = String(i + 1);
        const w = this.ts.measure(fFace, size, label);
        const x = s.pageNumbers === "center" ? left + (this.textW - w) / 2 : recto ? right - w : left;
        p.items.push({ t: "text", x, y: footBl, text: label, face: fFace, size, w, color: this.ink });
      }
      if (s.runningHeads && p.kind === "post" && !p.opensPost && headBl > size) {
        const raw = recto ? p.postTitle || bookletTitle : bookletTitle;
        let text = this.fonts.sanitize(hFace, raw);
        let w = this.ts.measure(hFace, size, text);
        while (w > this.textW * 0.8 && text.length > 4) {
          text = text.slice(0, Math.floor(text.length * 0.9)).trimEnd() + "…";
          w = this.ts.measure(hFace, size, text);
        }
        if (text) {
          const x = recto ? right - w : left;
          p.items.push({ t: "text", x, y: headBl, text, face: hFace, size, w, color: GRAY });
        }
      }
    });
  }
}

function run(input: LayoutInput, numbers: Record<string, number> | null): Booklet {
  const s = input.settings;
  const c = new Composer(s, input.fonts, input.images);
  const sections = input.sections.filter((sec) => sec.entries.length);
  const title = s.title.trim() || input.fallbackTitle;
  if (s.cover) c.cover(title, s.subtitle, sections);
  if (s.contents && sections.length) c.contents(sections, numbers);
  const multi = sections.length > 1;
  for (const sec of sections) {
    if (s.sourceDividers && multi) {
      c.divider(sec);
      // The divider's back stays blank so the source opens on a right-hand page.
      if (c.pages.length % 2 === 1) c.newPage("blank");
    }
    for (const e of sec.entries) c.post(e, sec, multi);
  }
  if (!c.pages.length) c.newPage("blank");
  c.finish(title);
  return { width: c.W, height: c.H, pages: c.pages, postPages: c.postPages, warnings: c.warnings };
}

export function layoutBooklet(input: LayoutInput): Booklet {
  const first = run(input, null);
  if (!input.settings.contents) return first;
  // Second pass with real page numbers. The number column's width is reserved
  // in both, so the pagination can't change between them.
  return run(input, first.postPages);
}
