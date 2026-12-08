/**
 * Sitemaps list every page a site wants indexed — usually the most complete
 * archive there is, but undifferentiated: posts sit beside tag pages, authors
 * and the about page. The agent narrows it with include/exclude patterns.
 */
import { fetchText } from "../platform/net";
import { toIsoDate } from "../extract/article";
import { titleFromUrl } from "./urls";
import type { Candidate, Progress } from "./candidate";

const ASSET = /\.(jpe?g|png|gif|webp|svg|pdf|mp3|mp4|zip|css|js)(\?|$)/i;

function childText(el: Element, name: string): string {
  return (el.getElementsByTagName(name)[0]?.textContent ?? "").trim();
}

function regex(p: string | undefined): RegExp | null {
  if (!p?.trim()) return null;
  try {
    return new RegExp(p, "i");
  } catch {
    throw new Error(`invalid pattern: ${p}`);
  }
}

export async function collectSitemap(
  sitemapUrl: string,
  opts: { include?: string; exclude?: string; max?: number; signal?: AbortSignal; onProgress?: Progress } = {},
): Promise<{ posts: Candidate[]; note: string }> {
  const include = regex(opts.include);
  const exclude = regex(opts.exclude);
  const max = opts.max ?? 5000;
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const queue: { url: string; depth: number }[] = [{ url: sitemapUrl, depth: 0 }];
  let visited = 0;
  let skipped = 0;
  const childNotes: string[] = [];

  while (queue.length && visited < 60 && out.length < max) {
    const { url, depth } = queue.shift()!;
    visited++;
    let xml: string;
    try {
      xml = (await fetchText(url, { accept: "application/xml, text/xml;q=0.9, */*;q=0.5", signal: opts.signal })).text;
    } catch (e) {
      if (depth === 0) throw e;
      childNotes.push(`could not read ${url}`);
      continue;
    }
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    if (doc.getElementsByTagName("parsererror").length) {
      if (depth === 0) throw new Error(`${url} is not a valid sitemap`);
      continue;
    }
    const children = Array.from(doc.getElementsByTagName("sitemap"));
    if (children.length) {
      if (depth >= 2) continue;
      const locs = children.map((c) => childText(c, "loc")).filter(Boolean);
      // Post sitemaps first; on big sites the rest are tags, pages and authors.
      const ranked = locs.sort((a, b) => score(b) - score(a));
      for (const loc of ranked) queue.push({ url: loc, depth: depth + 1 });
      continue;
    }
    for (const u of Array.from(doc.getElementsByTagName("url"))) {
      const loc = childText(u, "loc");
      if (!loc || seen.has(loc) || ASSET.test(loc)) continue;
      seen.add(loc);
      try {
        if (new URL(loc).pathname.replace(/\/$/, "") === "") continue; // the home page
      } catch {
        continue;
      }
      if ((include && !include.test(loc)) || (exclude && exclude.test(loc))) {
        skipped++;
        continue;
      }
      const newsTitle = childText(u, "news:title");
      out.push({
        url: loc,
        title: newsTitle || titleFromUrl(loc),
        titleGuessed: !newsTitle,
        date: toIsoDate(childText(u, "news:publication_date") || childText(u, "lastmod")),
      });
    }
    opts.onProgress?.(`Sitemap: ${out.length} URLs so far…`);
  }
  const notes = [`read ${visited} sitemap file(s)`];
  if (skipped) notes.push(`${skipped} URLs filtered out by the patterns`);
  if (childNotes.length) notes.push(childNotes.slice(0, 3).join("; "));
  notes.push("titles are guessed from URLs until each post is extracted; lastmod dates may be update dates, not publication dates");
  return { posts: out.slice(0, max), note: notes.join("; ") };
}

function score(loc: string): number {
  const l = loc.toLowerCase();
  if (/post|article|blog|entr|stor|news/.test(l)) return 2;
  if (/tag|categor|author|page|attachment|product|media|image/.test(l)) return 0;
  return 1;
}
