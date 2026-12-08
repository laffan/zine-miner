/**
 * A post's Markdown → the handful of block kinds a booklet prints. Lists and
 * quotes are flattened into paragraphs that carry their nesting, so the
 * layout only ever deals with paragraphs, code, pictures, rules and tables.
 */
import { marked, type Token, type Tokens } from "marked";

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  mono?: boolean;
  /** A hard line break (Markdown's two trailing spaces or <br>). */
  br?: boolean;
}

export interface Frame {
  /** Blockquote nesting. */
  quote: number;
  /** List nesting (0 outside lists). */
  list: number;
}

export interface ParaBlock {
  kind: "para";
  /** 0 for body text, 1–6 for headings inside a post. */
  level: number;
  runs: Run[];
  frame: Frame;
  /** List marker ("•", "3.") on the first paragraph of a list item. */
  marker?: string;
  /** Inside a tight list: no paragraph space after it. */
  tight?: boolean;
}

export interface CodeBlock {
  kind: "code";
  text: string;
  frame: Frame;
}

export interface ImageBlock {
  kind: "image";
  url: string;
  alt: string;
  caption: string;
  frame: Frame;
}

export interface RuleBlock {
  kind: "hr";
}

export interface TableBlock {
  kind: "table";
  header: Run[][];
  rows: Run[][][];
  align: ("left" | "center" | "right" | null)[];
  frame: Frame;
}

export type Block = ParaBlock | CodeBlock | ImageBlock | RuleBlock | TableBlock;

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–",
  hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", copy: "©", reg: "®", trade: "™",
};

export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

interface Style {
  bold?: boolean;
  italic?: boolean;
  mono?: boolean;
}

/** Inline tokens → runs, with pictures split out (they're blocks in print). */
type Inline = Run | { image: Tokens.Image };

function inline(tokens: Token[] | undefined, style: Style, out: Inline[]): void {
  for (const t of tokens ?? []) {
    switch (t.type) {
      case "text": {
        const tt = t as Tokens.Text;
        if (tt.tokens?.length) inline(tt.tokens, style, out);
        else out.push({ ...style, text: decodeEntities(tt.text) });
        break;
      }
      case "escape":
        out.push({ ...style, text: (t as Tokens.Escape).text });
        break;
      case "strong":
        inline((t as Tokens.Strong).tokens, { ...style, bold: true }, out);
        break;
      case "em":
        inline((t as Tokens.Em).tokens, { ...style, italic: true }, out);
        break;
      case "del":
        inline((t as Tokens.Del).tokens, style, out);
        break;
      case "codespan":
        out.push({ ...style, mono: true, text: decodeEntities((t as Tokens.Codespan).text) });
        break;
      case "link":
        inline((t as Tokens.Link).tokens, style, out);
        break;
      case "image":
        out.push({ image: t as Tokens.Image });
        break;
      case "br":
        out.push({ text: "\n", br: true });
        break;
      case "html": {
        const raw = (t as Tokens.HTML).text;
        if (/^<br\s*\/?>$/i.test(raw.trim())) out.push({ text: "\n", br: true });
        else {
          const text = decodeEntities(raw.replace(/<[^>]*>/g, ""));
          if (text) out.push({ ...style, text });
        }
        break;
      }
      default: {
        const anyT = t as { tokens?: Token[]; text?: string };
        if (anyT.tokens) inline(anyT.tokens, style, out);
        else if (typeof anyT.text === "string") out.push({ ...style, text: decodeEntities(anyT.text) });
      }
    }
  }
}

function trimRuns(runs: Run[]): Run[] {
  const out = runs.filter((r) => r.text.length);
  while (out.length && !out[0].br && !out[0].text.trim()) out.shift();
  while (out.length && (out[out.length - 1].br || !out[out.length - 1].text.trim())) out.pop();
  return out;
}

function hasText(runs: Run[]): boolean {
  return runs.some((r) => !r.br && r.text.trim());
}

function imageBlock(img: Tokens.Image, frame: Frame): ImageBlock {
  return {
    kind: "image",
    url: img.href,
    alt: decodeEntities(img.text ?? ""),
    caption: decodeEntities(img.title ?? ""),
    frame,
  };
}

/** Emits a paragraph, splitting it around any pictures it contains. */
function paragraph(
  tokens: Token[] | undefined,
  frame: Frame,
  out: Block[],
  extra: Partial<ParaBlock> = {},
  baseStyle: Style = {},
): void {
  const items: Inline[] = [];
  inline(tokens, baseStyle, items);
  let pending: Run[] = [];
  const flush = () => {
    const runs = trimRuns(pending);
    pending = [];
    if (!hasText(runs)) return;
    out.push({ kind: "para", level: 0, runs, frame, ...extra });
  };
  for (const it of items) {
    if ("image" in it) {
      flush();
      out.push(imageBlock(it.image, frame));
    } else pending.push(it);
  }
  flush();
}

function blocks(tokens: Token[], frame: Frame, out: Block[], tight = false): void {
  for (const t of tokens) {
    switch (t.type) {
      case "space":
      case "def":
        break;
      case "heading": {
        const h = t as Tokens.Heading;
        paragraph(h.tokens, frame, out, { level: Math.min(6, Math.max(1, h.depth)) });
        break;
      }
      case "paragraph":
        paragraph((t as Tokens.Paragraph).tokens, frame, out, tight ? { tight: true } : {});
        break;
      case "text": {
        // Bare text at block level: the content of a tight list item.
        const tt = t as Tokens.Text;
        paragraph(tt.tokens ?? [{ type: "text", raw: tt.raw, text: tt.text } as Tokens.Text], frame, out, { tight: true });
        break;
      }
      case "code": {
        const c = t as Tokens.Code;
        const text = c.text.replace(/\t/g, "  ").replace(/\s+$/, "");
        if (text) out.push({ kind: "code", text, frame });
        break;
      }
      case "hr":
        out.push({ kind: "hr" });
        break;
      case "blockquote":
        blocks((t as Tokens.Blockquote).tokens, { ...frame, quote: frame.quote + 1 }, out);
        break;
      case "list": {
        const l = t as Tokens.List;
        const start = typeof l.start === "number" ? l.start : 1;
        l.items.forEach((item, i) => {
          const marker = l.ordered ? `${start + i}.` : "•";
          const inner: Block[] = [];
          const itemFrame = { ...frame, list: frame.list + 1 };
          blocks(item.tokens, itemFrame, inner, !l.loose);
          const firstPara = inner.find((b): b is ParaBlock => b.kind === "para" && b.frame.list === itemFrame.list);
          if (firstPara) firstPara.marker = item.task ? (item.checked ? "☑" : "☐") : marker;
          else if (inner.length) {
            // An item that starts with a picture or code still gets its marker.
            out.push({ kind: "para", level: 0, runs: [{ text: "​" }], frame: itemFrame, marker, tight: true });
          }
          out.push(...inner);
        });
        break;
      }
      case "table": {
        const tb = t as Tokens.Table;
        const cell = (c: Tokens.TableCell): Run[] => {
          const items: Inline[] = [];
          inline(c.tokens, {}, items);
          return trimRuns(items.filter((x): x is Run => !("image" in x)));
        };
        out.push({
          kind: "table",
          header: tb.header.map(cell),
          rows: tb.rows.map((r) => r.map(cell)),
          align: tb.align,
          frame,
        });
        break;
      }
      case "html": {
        const raw = (t as Tokens.HTML).text;
        const img = /<img[^>]+src=["']([^"']+)["'][^>]*>/i.exec(raw);
        if (img) {
          const alt = /alt=["']([^"']*)["']/i.exec(raw)?.[1] ?? "";
          out.push({ kind: "image", url: decodeEntities(img[1]), alt: decodeEntities(alt), caption: "", frame });
        }
        const text = decodeEntities(raw.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
        if (text) out.push({ kind: "para", level: 0, runs: [{ text }], frame });
        break;
      }
      default: {
        const anyT = t as { tokens?: Token[] };
        if (anyT.tokens) blocks(anyT.tokens, frame, out, tight);
      }
    }
  }
}

export function parseBlocks(markdown: string): Block[] {
  const out: Block[] = [];
  blocks(marked.lexer(markdown), { quote: 0, list: 0 }, out);
  return out;
}

/** Picture URLs a post's Markdown references, in reading order. */
export function blockImageUrls(list: Block[]): string[] {
  return list.filter((b): b is ImageBlock => b.kind === "image").map((b) => b.url);
}
