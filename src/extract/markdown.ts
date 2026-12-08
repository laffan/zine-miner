/**
 * Cleaned article HTML → Markdown. Pictures keep their caption as the image
 * title (`![alt](src "caption")`), which is what the booklet prints under them.
 */
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";

let service: TurndownService | null = null;

function escapeTitle(s: string): string {
  return s.replace(/\s+/g, " ").replace(/"/g, "”").trim();
}

function imageMd(img: HTMLElement, caption = ""): string {
  const src = img.getAttribute("src");
  if (!src) return "";
  const alt = (img.getAttribute("alt") ?? "").replace(/[\[\]\n]/g, " ").trim();
  const title = caption ? ` "${escapeTitle(caption)}"` : "";
  return `![${alt}](${src}${title})`;
}

function turndown(): TurndownService {
  if (service) return service;
  const td = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
    strongDelimiter: "**",
    hr: "---",
    linkStyle: "inlined",
  });
  td.use(gfm);
  td.addRule("figure", {
    filter: "figure",
    replacement: (_content, node) => {
      const el = node as HTMLElement;
      const caption = (el.querySelector("figcaption")?.textContent ?? "").trim();
      const imgs = Array.from(el.querySelectorAll("img"));
      if (!imgs.length) return caption ? `\n\n${caption}\n\n` : "";
      return "\n\n" + imgs.map((img, i) => imageMd(img, i === imgs.length - 1 ? caption : "")).join("\n\n") + "\n\n";
    },
  });
  td.addRule("image", {
    filter: "img",
    replacement: (_content, node) => {
      const md = imageMd(node as HTMLElement);
      // Pictures are blocks in a booklet, never inline with a sentence.
      return md ? `\n\n${md}\n\n` : "";
    },
  });
  td.addRule("sup", {
    filter: "sup",
    replacement: (content) => {
      const t = content.trim();
      if (!t) return "";
      return /^\[?\d+\]?$/.test(t) ? `[${t.replace(/[\[\]]/g, "")}]` : `^${t}`;
    },
  });
  td.addRule("drop", { filter: ["script", "style", "noscript", "iframe"], replacement: () => "" });
  service = td;
  return td;
}

export function htmlToMarkdown(html: string): string {
  const md = turndown().turndown(html);
  return md
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

/** Drops a leading heading that only repeats the post's title. */
export function stripLeadingTitle(md: string, title: string): string {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const m = /^#{1,3}\s+(.+)\n+/.exec(md);
  if (m && title && norm(m[1]) === norm(title)) return md.slice(m[0].length).trim();
  return md;
}

export function wordCount(md: string): number {
  const text = md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~|-]/g, " ");
  return text.split(/\s+/).filter(Boolean).length;
}
