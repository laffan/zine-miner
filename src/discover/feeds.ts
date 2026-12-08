/**
 * RSS 2.0, RSS 1.0 and Atom. Many feeds carry each post's full text
 * (`content:encoded`); those posts need no further fetching. Most feeds only
 * hold the latest 10–20 posts, which is why the agent usually reaches for the
 * API or the sitemap for a full archive and uses the feed as a cross-check.
 */
import { fetchText } from "../platform/net";
import { toIsoDate } from "../extract/article";
import { decodeEntities } from "./wordpress";
import type { Candidate, Progress } from "./candidate";

function first(el: Element, ...names: string[]): Element | null {
  for (const n of names) {
    const found = el.getElementsByTagName(n)[0];
    if (found) return found;
  }
  return null;
}

function text(el: Element | null): string {
  return (el?.textContent ?? "").trim();
}

export function parseFeed(xml: string, baseUrl: string): { title: string; items: Candidate[] } {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("not a valid RSS/Atom feed");
  const root = doc.documentElement;
  const items: Candidate[] = [];
  const isAtom = root.localName === "feed";
  const title = text(first(isAtom ? root : first(root, "channel") ?? root, "title"));
  const entries = Array.from(root.getElementsByTagName(isAtom ? "entry" : "item"));
  for (const e of entries) {
    let link = "";
    if (isAtom) {
      const links = Array.from(e.getElementsByTagName("link"));
      const alt = links.find((l) => (l.getAttribute("rel") ?? "alternate") === "alternate") ?? links[0];
      link = alt?.getAttribute("href") ?? "";
    } else {
      link = text(first(e, "link")) || first(e, "guid")?.textContent?.trim() || "";
    }
    if (!link) continue;
    try {
      link = new URL(link, baseUrl).toString();
    } catch {
      continue;
    }
    const body = text(first(e, "content:encoded", "content")) || "";
    const summary = text(first(e, "description", "summary"));
    const bodyText = decodeEntities(body);
    items.push({
      url: link,
      title: decodeEntities(text(first(e, "title"))) || link,
      date: toIsoDate(text(first(e, "pubDate", "published", "updated", "dc:date"))),
      author: text(first(e, "dc:creator", "name", "author")) || undefined,
      excerpt: decodeEntities(summary).slice(0, 300) || undefined,
      // A feed body that is a real article rather than a teaser.
      html: bodyText.length > 1200 ? body : undefined,
      via: "feed",
    });
  }
  return { title, items };
}

function pagedUrl(feedUrl: string, page: number): string {
  const u = new URL(feedUrl);
  if (/blogger|blogspot|\/feeds\/posts\//.test(feedUrl)) {
    u.searchParams.set("start-index", String((page - 1) * 150 + 1));
    u.searchParams.set("max-results", "150");
  } else {
    u.searchParams.set("paged", String(page)); // WordPress feeds
  }
  return u.toString();
}

export async function collectFeed(
  feedUrl: string,
  opts: { pages?: number; signal?: AbortSignal; onProgress?: Progress } = {},
): Promise<{ posts: Candidate[]; note: string }> {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  let feedTitle = "";
  const pages = Math.max(1, Math.min(opts.pages ?? 1, 100));
  for (let page = 1; page <= pages; page++) {
    const url = page === 1 && !/blogger|blogspot|\/feeds\/posts\//.test(feedUrl) ? feedUrl : pagedUrl(feedUrl, page);
    let parsed: { title: string; items: Candidate[] };
    try {
      const res = await fetchText(url, { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5", signal: opts.signal });
      parsed = parseFeed(res.text, res.url);
    } catch (e) {
      if (page === 1) throw e;
      break;
    }
    feedTitle ||= parsed.title;
    let fresh = 0;
    for (const it of parsed.items) {
      if (seen.has(it.url)) continue;
      seen.add(it.url);
      out.push(it);
      fresh++;
    }
    opts.onProgress?.(`Feed: ${out.length} items so far…`);
    if (!fresh) break;
  }
  const full = out.filter((p) => p.html).length;
  return { posts: out, note: `feed "${feedTitle}"; ${full}/${out.length} items carry full text` };
}
