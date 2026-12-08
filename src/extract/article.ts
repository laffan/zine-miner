/**
 * Cuts the article out of a fetched page, and reads its metadata (title,
 * author, date) from the tags sites put there for social cards and search.
 *
 * With a CSS selector (set by the user or by the agent after a bad test
 * extraction) exactly that part of the page is taken. Otherwise Mozilla's
 * Readability decides, with the paragraph-density scorer from sub-digest as
 * a fallback when Readability finds nothing usable.
 */
import { Readability } from "@mozilla/readability";
import { parseHtml } from "./clean";

export interface PageArticle {
  title: string;
  author?: string;
  date?: string;
  excerpt?: string;
  html: string;
  /** Which part of the page the text came from, for the log. */
  container: string;
  textLength: number;
}

function meta(doc: Document, ...selectors: string[]): string | undefined {
  for (const sel of selectors) {
    const v = doc.querySelector(sel)?.getAttribute("content")?.trim();
    if (v) return v;
  }
  return undefined;
}

interface JsonLdArticle {
  headline?: string;
  datePublished?: string;
  author?: { name?: string } | { name?: string }[] | string;
}

function jsonLd(doc: Document): JsonLdArticle | undefined {
  for (const s of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const data = JSON.parse(s.textContent ?? "");
      const items: unknown[] = Array.isArray(data) ? data : data["@graph"] ? data["@graph"] : [data];
      for (const item of items) {
        const t = (item as { "@type"?: string | string[] })["@type"];
        const types = Array.isArray(t) ? t : [t];
        if (types.some((x) => typeof x === "string" && /Article|BlogPosting|NewsArticle|Posting/.test(x))) {
          return item as JsonLdArticle;
        }
      }
    } catch {
      /* malformed JSON-LD is common; ignore it */
    }
  }
  return undefined;
}

function authorName(a: JsonLdArticle["author"]): string | undefined {
  if (!a) return undefined;
  if (typeof a === "string") return a;
  const list = Array.isArray(a) ? a : [a];
  const names = list.map((x) => x?.name).filter(Boolean);
  return names.length ? names.join(", ") : undefined;
}

export function toIsoDate(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function pageMetadata(doc: Document): { title?: string; author?: string; date?: string; excerpt?: string } {
  const ld = jsonLd(doc);
  const title =
    meta(doc, 'meta[property="og:title"]', 'meta[name="twitter:title"]') ??
    ld?.headline ??
    doc.querySelector("h1")?.textContent?.trim() ??
    doc.title?.trim();
  const author =
    authorName(ld?.author) ??
    meta(doc, 'meta[name="author"]', 'meta[property="article:author"]', 'meta[name="parsely-author"]');
  const date = toIsoDate(
    meta(doc, 'meta[property="article:published_time"]', 'meta[name="date"]', 'meta[itemprop="datePublished"]', 'meta[name="parsely-pub-date"]') ??
      ld?.datePublished ??
      doc.querySelector("time[datetime]")?.getAttribute("datetime"),
  );
  const excerpt = meta(doc, 'meta[name="description"]', 'meta[property="og:description"]');
  return { title, author: author && !/^https?:/.test(author) ? author : undefined, date, excerpt };
}

function describe(el: Element): string {
  let s = el.tagName.toLowerCase();
  if (el.id) s += `#${el.id}`;
  const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 2) : [];
  for (const c of cls) if (c) s += `.${c}`;
  return s;
}

/** sub-digest's scorer: the deepest element still holding ~90% of the paragraph text. */
function densestContainer(doc: Document): Element | null {
  const scores = new Map<Element, number>();
  doc.querySelectorAll("p, li, blockquote").forEach((p) => {
    if (p.closest("nav, header, footer, aside, form")) return;
    const len = (p.textContent ?? "").replace(/\s+/g, " ").trim().length;
    if (len < 25) return;
    for (let a: Element | null = p.parentElement; a; a = a.parentElement) {
      scores.set(a, (scores.get(a) ?? 0) + len);
    }
  });
  let top = 0;
  scores.forEach((v) => (top = Math.max(top, v)));
  if (!top) return null;
  let best: Element | null = null;
  let bestDepth = -1;
  scores.forEach((v, el) => {
    if (v < top * 0.9) return;
    let depth = 0;
    for (let a = el.parentElement; a; a = a.parentElement) depth++;
    if (depth > bestDepth) {
      best = el;
      bestDepth = depth;
    }
  });
  return best;
}

export function extractArticle(html: string, url: string, selector?: string): PageArticle {
  const doc = parseHtml(html, url);
  const md = pageMetadata(doc);

  if (selector?.trim()) {
    let found: Element[] = [];
    try {
      found = Array.from(doc.querySelectorAll(selector));
    } catch {
      throw new Error(`invalid CSS selector: ${selector}`);
    }
    if (!found.length) throw new Error(`no element on the page matches "${selector}"`);
    const htmlOut = found.map((e) => e.outerHTML).join("\n");
    return {
      title: md.title ?? "",
      author: md.author,
      date: md.date,
      excerpt: md.excerpt,
      html: htmlOut,
      container: selector,
      textLength: found.reduce((n, e) => n + (e.textContent ?? "").trim().length, 0),
    };
  }

  const clone = doc.cloneNode(true) as Document;
  const parsed = new Readability(clone, { keepClasses: true, charThreshold: 300 }).parse();
  if (parsed?.content && (parsed.textContent ?? "").trim().length > 200) {
    return {
      title: md.title || parsed.title || "",
      author: md.author || parsed.byline || undefined,
      date: md.date || toIsoDate(parsed.publishedTime),
      excerpt: md.excerpt || parsed.excerpt || undefined,
      html: parsed.content,
      container: "readability",
      textLength: (parsed.textContent ?? "").trim().length,
    };
  }

  const dense = densestContainer(doc);
  const el = dense ?? doc.body;
  return {
    title: md.title ?? "",
    author: md.author,
    date: md.date,
    excerpt: md.excerpt,
    html: el.innerHTML,
    container: dense ? describe(dense) : "body",
    textLength: (el.textContent ?? "").trim().length,
  };
}
