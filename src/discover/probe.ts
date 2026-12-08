/**
 * The agent's eyes: `probeSite` sizes up a source (what platform, which feeds
 * and sitemaps, whether a known API answers), and `readPage` turns any page
 * into a compact digest — title, pagination hints and the links on it — which
 * is what finding a list of posts by hand comes down to.
 */
import { fetchText, NetError } from "../platform/net";
import type { Platform } from "../types";
import { isSubstack } from "./substack";
import { normalizeUrl, sameSite, siteRoot, truncate, withScheme } from "./urls";

export interface ProbeReport {
  url: string;
  finalUrl: string;
  title: string;
  platform: Platform;
  generator?: string;
  feeds: string[];
  sitemaps: string[];
  wordpressRestRoot?: string;
  notes: string[];
}

export async function probeSite(input: string, signal?: AbortSignal): Promise<ProbeReport> {
  const url = withScheme(input);
  const report: ProbeReport = { url, finalUrl: url, title: "", platform: "generic", feeds: [], sitemaps: [], notes: [] };
  let html = "";
  try {
    const res = await fetchText(url, { signal });
    html = res.text;
    report.finalUrl = res.url;
  } catch (e) {
    report.notes.push(`home page could not be read: ${(e as Error).message}`);
    if (e instanceof NetError && e.kind === "cors") return report;
  }
  const origin = siteRoot(report.finalUrl);
  const host = new URL(origin).hostname;

  if (html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    report.title = (doc.querySelector('meta[property="og:site_name"]')?.getAttribute("content") || doc.title || "").trim();
    report.generator = doc.querySelector('meta[name="generator"]')?.getAttribute("content") ?? undefined;
    doc.querySelectorAll('link[rel="alternate"]').forEach((l) => {
      const type = l.getAttribute("type") ?? "";
      const href = l.getAttribute("href");
      if (href && /rss|atom|xml/.test(type)) {
        const abs = normalizeUrl(href, report.finalUrl);
        if (abs && !report.feeds.includes(abs) && !/comments\/feed/.test(abs)) report.feeds.push(abs);
      }
    });
    const api = doc.querySelector('link[rel="https://api.w.org/"]')?.getAttribute("href");
    if (api) report.wordpressRestRoot = new URL(api, report.finalUrl).toString();
    const gen = (report.generator ?? "").toLowerCase();
    if (/substackcdn\.com|substack\.com\/api|window\._preloads/.test(html) || host.endsWith("substack.com")) report.platform = "substack";
    else if (api || gen.includes("wordpress") || /\/wp-content\//.test(html)) report.platform = "wordpress";
    else if (gen.includes("ghost")) report.platform = "ghost";
    else if (gen.includes("blogger") || host.endsWith("blogspot.com")) report.platform = "blogger";
    else if (host.endsWith("medium.com") || /cdn-client\.medium\.com/.test(html)) report.platform = "medium";
    else if (host.endsWith("tumblr.com") || /assets\.tumblr\.com/.test(html)) report.platform = "tumblr";
  }

  if (report.platform === "substack" || host.endsWith("substack.com")) {
    if (await isSubstack(origin, signal)) {
      report.platform = "substack";
      report.notes.push(`Substack archive API answers at ${origin}/api/v1/archive — use collect_substack`);
    } else {
      report.notes.push("looks like Substack but the archive API did not answer");
    }
  } else if (!html) {
    // Custom-domain Substacks are worth a direct check when the page itself was unreadable.
    if (await isSubstack(origin, signal)) {
      report.platform = "substack";
      report.notes.push(`Substack archive API answers at ${origin}/api/v1/archive — use collect_substack`);
    }
  }
  if (report.platform === "wordpress") {
    report.wordpressRestRoot ??= `${origin}/wp-json/`;
    report.notes.push(`WordPress REST API root: ${report.wordpressRestRoot} — use collect_wordpress`);
    if (host.endsWith("wordpress.com")) report.notes.push(`wordpress.com blogs also answer at https://public-api.wordpress.com/wp/v2/sites/${host}/`);
  }
  if (report.platform === "blogger") {
    report.feeds.unshift(`${origin}/feeds/posts/default?alt=rss&max-results=150`);
    report.notes.push("Blogger feeds carry full text and page with start-index — collect_feed with pages > 1");
  }
  if (report.platform === "ghost") report.sitemaps.push(`${origin}/sitemap-posts.xml`);
  if (report.platform === "medium") report.notes.push("Medium feeds hold only the latest ~10 posts; the archive is on the profile page");

  // robots.txt names the sitemaps a site actually has.
  try {
    const robots = await fetchText(`${origin}/robots.txt`, { accept: "text/plain", signal, timeoutMs: 15_000 });
    for (const m of robots.text.matchAll(/^\s*sitemap:\s*(\S+)/gim)) {
      if (!report.sitemaps.includes(m[1])) report.sitemaps.push(m[1]);
    }
  } catch {
    /* no robots.txt */
  }
  if (!report.sitemaps.length) report.sitemaps.push(`${origin}/sitemap.xml (not confirmed)`);
  if (!report.feeds.length && report.platform !== "substack") {
    const guess = report.platform === "ghost" || report.platform === "tumblr" ? "/rss" : "/feed";
    report.feeds.push(`${origin}${guess} (not confirmed)`);
  }
  if (report.platform === "substack") report.feeds.unshift(`${origin}/feed`);
  return report;
}

const SKIP_LINK = /^(mailto:|tel:|javascript:|#)/i;

export async function readPage(url: string, signal?: AbortSignal, maxLinks = 250): Promise<string> {
  const res = await fetchText(withScheme(url), { signal });
  const type = res.contentType.toLowerCase();
  if (/json|xml|rss|atom|text\/plain/.test(type) && !/html/.test(type)) {
    return `URL: ${res.url}\nContent-Type: ${res.contentType}\n\n${truncate(res.text, 14_000)}`;
  }
  const doc = new DOMParser().parseFromString(res.text, "text/html");
  const lines: string[] = [`URL: ${res.url}`, `Title: ${doc.title.trim()}`];
  const desc = doc.querySelector('meta[name="description"]')?.getAttribute("content");
  if (desc) lines.push(`Description: ${desc.trim()}`);
  const gen = doc.querySelector('meta[name="generator"]')?.getAttribute("content");
  if (gen) lines.push(`Generator: ${gen}`);
  const next = doc.querySelector('link[rel="next"], a[rel="next"]')?.getAttribute("href");
  if (next) lines.push(`rel=next: ${new URL(next, res.url)}`);

  const headings = Array.from(doc.querySelectorAll("h1, h2, h3"))
    .map((h) => (h.textContent ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 25);
  if (headings.length) lines.push(`Headings: ${headings.join(" | ")}`);

  const seen = new Set<string>();
  const own: string[] = [];
  const other: string[] = [];
  const pager: string[] = [];
  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    const raw = a.getAttribute("href") ?? "";
    if (SKIP_LINK.test(raw)) continue;
    const abs = normalizeUrl(raw, res.url);
    if (!abs || seen.has(abs) || /\.(jpe?g|png|gif|webp|svg|css|js)(\?|$)/i.test(abs)) continue;
    seen.add(abs);
    const label = (a.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 90) || a.getAttribute("aria-label") || "";
    const ctx = a.closest("h1,h2,h3,h4") ? " [heading]" : a.closest("article") ? " [article]" : a.closest("nav,header,footer") ? " [nav]" : "";
    const line = `- ${label || "(no text)"} → ${abs}${ctx}`;
    if (/^(next|older|more|previous|newer|load more|›|»|→|\d+)$/i.test(label) || /[?&/](page|paged|p)[=/]\d+/.test(abs)) pager.push(line);
    if (sameSite(abs, res.url)) own.push(line);
    else other.push(line);
  }
  if (pager.length) lines.push(`Pagination-like links:\n${pager.slice(0, 20).join("\n")}`);
  const links = [...own, ...other];
  lines.push(`Links (${links.length} total, same-site first${links.length > maxLinks ? `, first ${maxLinks} shown` : ""}):`);
  lines.push(...links.slice(0, maxLinks));
  const body = (doc.body?.textContent ?? "").replace(/\s+/g, " ").trim();
  lines.push(`Text excerpt: ${body.slice(0, 1200)}`);
  return truncate(lines.join("\n"), 24_000);
}
