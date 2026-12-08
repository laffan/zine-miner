/**
 * Substack's public JSON API. The archive endpoint pages with a cursor and
 * returns each post's full `body_html`, so a whole publication's text can be
 * collected without opening a single post page. (Older deployments paged with
 * `offset`; that is tried if the cursor form is refused.)
 */
import { fetchJson } from "../platform/net";
import { toIsoDate } from "../extract/article";
import type { Candidate, Progress } from "./candidate";

interface SubstackPost {
  title?: string;
  subtitle?: string;
  slug?: string;
  canonical_url?: string;
  post_date?: string;
  audience?: string;
  type?: string;
  body_html?: string | null;
  truncated_body_text?: string;
  publishedBylines?: { name?: string }[];
}

interface ArchivePage {
  posts?: SubstackPost[];
  nextCursor?: string | null;
}

const PAGE = 25;

function toCandidate(p: SubstackPost, origin: string): Candidate | null {
  const url = p.canonical_url || (p.slug ? `${origin}/p/${p.slug}` : "");
  if (!url || !p.title) return null;
  const author = (p.publishedBylines ?? []).map((b) => b.name).filter(Boolean).join(", ") || undefined;
  return {
    url,
    title: p.title,
    date: toIsoDate(p.post_date),
    author,
    excerpt: p.subtitle || undefined,
    html: p.body_html || undefined,
    via: "api",
    paywalled: !!p.audience && p.audience !== "everyone",
  };
}

export async function isSubstack(origin: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const { data } = await fetchJson<ArchivePage | SubstackPost[]>(`${origin}/api/v1/archive?sort=new&limit=1`, { signal, timeoutMs: 20_000 });
    return Array.isArray(data) ? true : Array.isArray(data.posts);
  } catch {
    return false;
  }
}

export async function collectSubstack(
  origin: string,
  opts: { max?: number; signal?: AbortSignal; onProgress?: Progress } = {},
): Promise<{ posts: Candidate[]; note: string }> {
  const max = opts.max ?? 5000;
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const types = new Map<string, number>();
  let cursor: string | null = null;
  let mode: "cursor" | "offset" = "cursor";
  let consumed = 0;
  let stopped = "";

  for (let page = 0; page < 400 && out.length < max; page++) {
    let url = `${origin}/api/v1/archive?sort=new&limit=${PAGE}`;
    if (mode === "offset") url += `&offset=${consumed}`;
    else if (cursor) url += `&cursor=${encodeURIComponent(cursor)}`;
    let data: ArchivePage | SubstackPost[];
    try {
      data = (await fetchJson<ArchivePage | SubstackPost[]>(url, { signal: opts.signal })).data;
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      if (mode === "cursor" && page > 0) {
        mode = "offset"; // the cursor was refused; try the older paging once
        continue;
      }
      if (!out.length) throw e;
      stopped = ` (stopped early: ${(e as Error).message})`;
      break;
    }
    const posts = Array.isArray(data) ? data : data.posts ?? [];
    if (!posts.length) break;
    consumed += posts.length;
    let fresh = 0;
    for (const p of posts) {
      const c = toCandidate(p, origin);
      if (!c || seen.has(c.url)) continue;
      seen.add(c.url);
      const t = p.type ?? "newsletter";
      types.set(t, (types.get(t) ?? 0) + 1);
      out.push(c);
      fresh++;
    }
    opts.onProgress?.(`Substack archive: ${out.length} posts so far…`);
    if (!fresh) break;
    if (Array.isArray(data)) {
      mode = "offset"; // the old API returned a bare array and paged by offset
    } else if (mode === "cursor") {
      cursor = data.nextCursor ?? null;
      if (!cursor) break;
    }
  }
  const typeNote = Array.from(types.entries()).map(([t, n]) => `${n} ${t}`).join(", ");
  return { posts: out.slice(0, max), note: `post types: ${typeNote || "none"}${stopped}` };
}

/** One post's full body, for posts found some other way. */
export async function fetchSubstackPost(postUrl: string, signal?: AbortSignal): Promise<Candidate | null> {
  const u = new URL(postUrl);
  const m = /\/p\/([^/?#]+)/.exec(u.pathname);
  if (!m) return null;
  const { data } = await fetchJson<SubstackPost>(`${u.protocol}//${u.host}/api/v1/posts/${m[1]}`, { signal });
  return toCandidate(data, `${u.protocol}//${u.host}`);
}
