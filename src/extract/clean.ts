/**
 * Turns an article's HTML — from a platform API or cut out of a page — into
 * something worth printing: absolute URLs, real image sources instead of lazy
 * placeholders, and none of the subscribe boxes, share bars, icon buttons and
 * comment sections that sit inside most post bodies. The result is sanitized,
 * so it can be shown in the HTML view as-is.
 */
import DOMPurify from "dompurify";

/** class/id words that mean "furniture", matched as whole words (see has_word in sub-digest). */
const CHROME_WORDS = new Set([
  "comment", "comments", "share", "sharing", "social", "subscribe", "subscription", "signup",
  "promo", "promotion", "sidebar", "related", "recommended", "recommendations", "banner",
  "cookie", "consent", "paywall", "popup", "modal", "ad", "ads", "advert", "advertisement",
  "sponsor", "sponsored", "breadcrumb", "breadcrumbs", "pagination", "toolbar", "masthead",
  "skip", "ufi", "likes", "reactions", "restack", "byline", "author-box",
]);
const CHROME_PHRASES = ["sr-only", "screen-reader", "visually-hidden", "sign-up", "image-link-expand"];

/** Substack's own furniture inside body_html. */
const SUBSTACK_JUNK = [
  ".subscription-widget-wrap",
  ".subscription-widget-wrap-editor",
  ".subscribe-widget",
  ".button-wrapper",
  ".captioned-button-wrap",
  ".image-link-expand",
  ".share-dialog",
  ".post-ufi",
  ".paywall-jump",
  ".restack-image",
  ".pencraft.icon-container",
  ".community-chat",
  ".poll-embed",
];

const DROP_TAGS = [
  "script", "style", "noscript", "template", "form", "button", "input", "select", "textarea",
  "svg", "canvas", "audio", "object", "embed", "nav", "aside", "footer", "dialog", "link", "meta",
];

const IMAGE_NOISE = ["pixel", "spacer", "tracking", "/icons/", "/icon/", "avatar", "gravatar", "emoji", "1x1", "feeds.feedburner"];

export interface CleanResult {
  html: string;
  text: string;
}

export function parseHtml(html: string, baseUrl: string): Document {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const base = doc.createElement("base");
  base.href = baseUrl;
  doc.head.prepend(base);
  return doc;
}

function names(el: Element): string {
  return `${el.id} ${typeof el.className === "string" ? el.className : ""}`.toLowerCase();
}

function isChrome(el: Element): boolean {
  if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return true;
  const role = el.getAttribute("role");
  if (role && ["navigation", "banner", "complementary", "contentinfo", "search", "dialog"].includes(role)) return true;
  const n = names(el);
  if (!n.trim()) return false;
  if (CHROME_PHRASES.some((p) => n.includes(p))) return true;
  return n.split(/[^a-z0-9]+/).some((t) => t && CHROME_WORDS.has(t));
}

function textLength(el: Element | null): number {
  return (el?.textContent ?? "").replace(/\s+/g, " ").trim().length;
}

/** Picks the image's real address out of src / srcset / lazy-loading attributes. */
export function bestImageSrc(img: Element, base: string): string | null {
  const candidates: { url: string; w: number }[] = [];
  const srcset = img.getAttribute("srcset") || img.getAttribute("data-srcset") || "";
  for (const part of srcset.split(/,\s+(?=\S)/)) {
    const [u, d] = part.trim().split(/\s+/);
    if (!u) continue;
    const w = d?.endsWith("w") ? parseInt(d, 10) : d?.endsWith("x") ? parseFloat(d) * 1000 : 0;
    candidates.push({ url: u, w: Number.isFinite(w) ? w : 0 });
  }
  let pick: string | null = null;
  if (candidates.length) {
    // The largest one that isn't absurd; widths above ~2000 only cost download time.
    const sorted = candidates.sort((a, b) => a.w - b.w);
    pick = (sorted.filter((c) => c.w <= 2000).pop() ?? sorted[0]).url;
  }
  const attrs = ["data-src", "data-original", "data-lazy-src", "data-full-url", "src"];
  for (const a of attrs) {
    if (pick) break;
    const v = img.getAttribute(a)?.trim();
    if (v && !v.startsWith("data:")) pick = v;
  }
  if (!pick) return null;
  try {
    const u = new URL(pick, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const lower = u.toString().toLowerCase();
    if (IMAGE_NOISE.some((p) => lower.includes(p))) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function tiny(img: Element): boolean {
  const w = parseInt(img.getAttribute("width") ?? "", 10);
  const h = parseInt(img.getAttribute("height") ?? "", 10);
  return (Number.isFinite(w) && w <= 3) || (Number.isFinite(h) && h <= 3);
}

function videoLink(doc: Document, src: string): Element | null {
  try {
    const u = new URL(src, doc.baseURI);
    const host = u.hostname.replace(/^www\./, "");
    if (!/youtube|youtu\.be|vimeo|loom|spotify|soundcloud|bandcamp/.test(host)) return null;
    const p = doc.createElement("p");
    const a = doc.createElement("a");
    a.href = u.toString();
    a.textContent = `[Embedded media: ${u.toString()}]`;
    p.appendChild(a);
    return p;
  } catch {
    return null;
  }
}

/**
 * Cleans an article fragment. `html` may be a whole document or a body
 * fragment; `baseUrl` is the post's address, for resolving relative links.
 */
export function cleanArticleHtml(html: string, baseUrl: string): CleanResult {
  const doc = parseHtml(html, baseUrl);
  const body = doc.body;
  const total = textLength(body) || 1;

  // Embedded players become a line with their address; everything else in an iframe is dropped.
  body.querySelectorAll("iframe").forEach((f) => {
    const link = videoLink(doc, f.getAttribute("src") || f.getAttribute("data-src") || "");
    if (link) f.replaceWith(link);
    else f.remove();
  });
  body.querySelectorAll("video").forEach((v) => {
    const src = v.getAttribute("src") || v.querySelector("source")?.getAttribute("src") || "";
    const link = src ? videoLink(doc, src) : null;
    if (link) v.replaceWith(link);
    else v.remove();
  });

  body.querySelectorAll(DROP_TAGS.join(",")).forEach((el) => el.remove());
  body.querySelectorAll(SUBSTACK_JUNK.join(",")).forEach((el) => el.remove());

  // Substack footnotes: inline anchors become [n]; the notes at the end become paragraphs.
  body.querySelectorAll("a.footnote-anchor").forEach((a) => {
    const sup = doc.createElement("sup");
    sup.textContent = (a.textContent ?? "").trim();
    a.replaceWith(sup);
  });
  body.querySelectorAll("div.footnote").forEach((fn) => {
    const num = (fn.querySelector(".footnote-number")?.textContent ?? "").trim();
    const content = fn.querySelector(".footnote-content");
    const wrap = doc.createElement("div");
    wrap.className = "zm-footnote";
    if (content) {
      const first = content.querySelector("p");
      if (first && num) first.prepend(doc.createTextNode(`[${num}] `));
      wrap.append(...Array.from(content.childNodes));
    }
    fn.replaceWith(wrap);
  });

  // Furniture by name — but never something holding most of the text, which
  // would mean the whole article is wrapped in a misleadingly named element.
  Array.from(body.querySelectorAll("*")).forEach((el) => {
    if (!el.isConnected) return;
    if (isChrome(el) && textLength(el) < total * 0.5) el.remove();
  });

  // Images: real sources, no placeholders, no tracking pixels, no wrapping links.
  body.querySelectorAll("picture source").forEach((s) => s.remove());
  body.querySelectorAll("img").forEach((img) => {
    const src = bestImageSrc(img, baseUrl);
    if (!src || tiny(img)) {
      img.remove();
      return;
    }
    const clean = doc.createElement("img");
    clean.setAttribute("src", src);
    const alt = img.getAttribute("alt")?.trim();
    if (alt) clean.setAttribute("alt", alt);
    const w = img.getAttribute("width");
    const h = img.getAttribute("height");
    if (w && h) {
      clean.setAttribute("width", w);
      clean.setAttribute("height", h);
    }
    img.replaceWith(clean);
  });
  body.querySelectorAll("a").forEach((a) => {
    const kids = Array.from(a.childNodes).filter((n) => n.nodeType !== 3 || (n.textContent ?? "").trim());
    if (kids.length && kids.every((k) => k.nodeType === 1 && ((k as Element).tagName === "IMG" || (k as Element).querySelector("img")) && !(k.textContent ?? "").trim())) {
      a.replaceWith(...Array.from(a.childNodes)); // an image wrapped in a link to itself
      return;
    }
    const href = a.getAttribute("href");
    if (href) {
      try {
        a.setAttribute("href", new URL(href, baseUrl).toString());
      } catch {
        a.removeAttribute("href");
      }
    }
  });

  // Collapse wrappers left empty by all of the above.
  for (let pass = 0; pass < 3; pass++) {
    body.querySelectorAll("p, div, span, section, figure, li, blockquote, h1, h2, h3, h4, h5, h6").forEach((el) => {
      if (!(el.textContent ?? "").trim() && !el.querySelector("img, hr, br")) el.remove();
    });
  }

  const sanitized = DOMPurify.sanitize(body.innerHTML, {
    FORBID_ATTR: ["style", "class", "id", "srcset", "sizes", "loading", "decoding", "fetchpriority"],
    FORBID_TAGS: ["style", "form", "input", "button"],
    ALLOW_DATA_ATTR: false,
  }) as string;
  return { html: sanitized, text: (body.textContent ?? "").replace(/\s+/g, " ").trim() };
}
