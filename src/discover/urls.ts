/** URL helpers shared by the collectors and the agent's tools. */

/** Canonical form for de-duplication: no hash, no tracking params, no trailing slash. */
export function normalizeUrl(raw: string, base?: string): string | null {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    for (const p of Array.from(u.searchParams.keys())) {
      if (/^(utm_|ref$|ref_src$|source$|s$|r$|triedRedirect$|publication_id$|post_id$|isFreemail$|token$)/i.test(p)) {
        u.searchParams.delete(p);
      }
    }
    u.hostname = u.hostname.toLowerCase();
    let s = u.toString();
    if (s.endsWith("/") && u.pathname !== "/") s = s.slice(0, -1);
    return s;
  } catch {
    return null;
  }
}

export function siteRoot(raw: string): string {
  const u = new URL(withScheme(raw));
  return `${u.protocol}//${u.host}`;
}

export function withScheme(raw: string): string {
  const t = raw.trim();
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

/** "the-joy-of-print-2" → "The joy of print 2" — a stand-in title until the page is read. */
export function titleFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const seg = u.pathname.split("/").filter(Boolean).pop() ?? u.hostname;
    const words = decodeURIComponent(seg).replace(/\.(html?|php|aspx?)$/i, "").replace(/[-_]+/g, " ").trim();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : u.hostname;
  } catch {
    return url;
  }
}

export function sameSite(a: string, b: string): boolean {
  try {
    const ha = new URL(a).hostname.replace(/^www\./, "");
    const hb = new URL(b).hostname.replace(/^www\./, "");
    return ha === hb || ha.endsWith("." + hb) || hb.endsWith("." + ha);
  } catch {
    return false;
  }
}

export function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n) + `\n…[truncated, ${s.length - n} more characters]`;
}
