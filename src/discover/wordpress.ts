/**
 * WordPress's REST API (`/wp-json/wp/v2/posts`) lists every published post
 * with its full rendered content, and — unusually — allows cross-origin
 * reads, so this collector works in the plain web build without a proxy.
 */
import { netFetch } from "../platform/net";
import { toIsoDate } from "../extract/article";
import type { Candidate, Progress } from "./candidate";

interface WpPost {
  link?: string;
  date_gmt?: string;
  date?: string;
  title?: { rendered?: string };
  content?: { rendered?: string; protected?: boolean };
  excerpt?: { rendered?: string };
  _embedded?: { author?: { name?: string }[] };
}

const PER_PAGE = 50;

export function decodeEntities(html: string): string {
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
  return (doc.body.textContent ?? "").replace(/\s+/g, " ").trim();
}

function postsUrl(root: string, page: number): string {
  const params = `per_page=${PER_PAGE}&page=${page}&_embed=author&orderby=date&order=desc`;
  if (root.includes("rest_route=")) {
    // Sites without pretty permalinks: https://site/?rest_route=/wp/v2/posts&…
    return `${root.endsWith("/") ? root : root + "/"}wp/v2/posts&${params}`;
  }
  return `${root.replace(/\/?$/, "/")}wp/v2/posts?${params}`;
}

export async function collectWordPress(
  restRoot: string,
  opts: { max?: number; signal?: AbortSignal; onProgress?: Progress } = {},
): Promise<{ posts: Candidate[]; note: string }> {
  const max = opts.max ?? 5000;
  const out: Candidate[] = [];
  const seen = new Set<string>();
  let protectedCount = 0;
  for (let page = 1; page <= 200 && out.length < max; page++) {
    const res = await netFetch(postsUrl(restRoot, page), {
      accept: "application/json",
      signal: opts.signal,
      allowErrorStatus: true,
    });
    if (res.status === 400 && page > 1) break; // past the last page
    if (res.status < 200 || res.status >= 300) {
      if (page === 1) throw new Error(`WordPress API answered HTTP ${res.status} at ${restRoot}`);
      break;
    }
    let posts: WpPost[];
    try {
      posts = JSON.parse(await res.text());
    } catch {
      throw new Error(`WordPress API at ${restRoot} didn't return JSON`);
    }
    if (!Array.isArray(posts) || !posts.length) break;
    for (const p of posts) {
      if (!p.link || seen.has(p.link)) continue;
      seen.add(p.link);
      if (p.content?.protected) protectedCount++;
      out.push({
        url: p.link,
        title: decodeEntities(p.title?.rendered ?? "") || p.link,
        date: toIsoDate(p.date_gmt ? p.date_gmt + "Z" : p.date),
        author: p._embedded?.author?.[0]?.name,
        excerpt: decodeEntities(p.excerpt?.rendered ?? "").slice(0, 300) || undefined,
        html: p.content?.protected ? undefined : p.content?.rendered,
        via: "api",
        paywalled: p.content?.protected,
      });
    }
    opts.onProgress?.(`WordPress API: ${out.length} posts so far…`);
    if (posts.length < PER_PAGE) break;
  }
  return {
    posts: out.slice(0, max),
    note: protectedCount ? `${protectedCount} password-protected` : "",
  };
}

/** wordpress.com-hosted blogs answer on the public API rather than their own domain. */
export function wordpressComRoot(host: string): string {
  return `https://public-api.wordpress.com/wp/v2/sites/${host}/`;
}
