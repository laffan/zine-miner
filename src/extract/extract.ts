/**
 * Getting one post from "a URL in the list" to "clean HTML + Markdown + its
 * pictures on the device". No model writes any of it: the text is whatever
 * the site published, taken from (in order of preference)
 *
 * 1. the body a collector already received (Substack / WordPress API, a
 *    full-text feed),
 * 2. Substack's per-post API,
 * 3. the post's page, cut down to the article (selector or Readability),
 * 4. in the web build with no proxy and Claude as the provider, Claude's
 *    server-side web fetch (text only).
 */
import { marked } from "marked";
import type { Post, PostContent, Source, ContentVia } from "../types";
import { canReadAnySite, fetchText, NetError } from "../platform/net";
import { fetchViaClaude } from "../ai/claude";
import { claudeFetchAvailable, type AppSettings } from "../platform/appSettings";
import { fetchSubstackPost } from "../discover/substack";
import { cleanArticleHtml } from "./clean";
import { extractArticle } from "./article";
import { htmlToMarkdown, stripLeadingTitle, wordCount } from "./markdown";
import { collectImage, markdownImageUrls } from "./images";
import { log } from "../log";

export interface ExtractOutcome {
  post: Partial<Post>;
  content: Pick<PostContent, "html" | "markdown">;
}

interface RawArticle {
  html: string;
  via: ContentVia;
  baseUrl: string;
  title?: string;
  author?: string;
  date?: string;
  paywalled?: boolean;
  /** Already Markdown (web-fetch fallback); skips the HTML conversion. */
  markdown?: string;
}

async function rawArticle(
  post: Post,
  source: Source,
  existing: PostContent | undefined,
  settings: AppSettings,
  signal?: AbortSignal,
): Promise<RawArticle> {
  if (existing?.prefetched && existing.html) {
    return { html: existing.html, via: post.via ?? "api", baseUrl: post.url };
  }

  const isSubstackPost = source.platform === "substack" && /\/p\/[^/]+/.test(new URL(post.url).pathname);
  if (isSubstackPost) {
    try {
      const c = await fetchSubstackPost(post.url, signal);
      if (c?.html) {
        return { html: c.html, via: "api", baseUrl: post.url, title: c.title, author: c.author, date: c.date, paywalled: c.paywalled };
      }
    } catch (e) {
      if (signal?.aborted) throw e;
      log.warn("extract", `Substack API had no body for ${post.url}; reading the page instead (${(e as Error).message})`);
    }
  }

  try {
    const res = await fetchText(post.url, { signal });
    const art = extractArticle(res.text, res.url, source.contentSelector);
    log.info("extract", `${post.url}: ${art.textLength.toLocaleString()} chars from ${art.container}`);
    return { html: art.html, via: "page", baseUrl: res.url, title: art.title, author: art.author, date: art.date };
  } catch (e) {
    if (!(e instanceof NetError && e.kind === "cors") || canReadAnySite() || !claudeFetchAvailable(settings)) throw e;
    log.warn("extract", `Browser can't read ${post.url}; fetching its text through Claude (pictures are lost this way)`);
    const got = await fetchViaClaude(settings, post.url, signal);
    const md = got.text.trim();
    return { html: await marked.parse(md), markdown: md, via: "claude", baseUrl: post.url, title: got.title };
  }
}

export async function extractPost(
  post: Post,
  source: Source,
  existing: PostContent | undefined,
  settings: AppSettings,
  signal?: AbortSignal,
): Promise<ExtractOutcome> {
  const raw = await rawArticle(post, source, existing, settings, signal);
  const cleaned = cleanArticleHtml(raw.html, raw.baseUrl);
  const title = post.titleGuessed && raw.title ? raw.title : post.title || raw.title || post.url;
  let markdown = raw.markdown ?? htmlToMarkdown(cleaned.html);
  markdown = stripLeadingTitle(markdown, title);
  if (!markdown.trim()) throw new Error("no article text found on the page");

  // Pictures: downloaded now so the booklet can lay them out offline. A
  // picture that won't download is noted and left out; the post still counts.
  const urls = markdownImageUrls(markdown);
  let ok = 0;
  const queue = [...urls];
  const worker = async () => {
    for (let u = queue.shift(); u; u = queue.shift()) {
      try {
        if (await collectImage(u, signal)) ok++;
      } catch (e) {
        if (signal?.aborted) throw e;
        log.warn("images", `${u}: ${(e as Error).message}`);
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);

  return {
    post: {
      title,
      titleGuessed: false,
      author: post.author || raw.author,
      date: post.date || raw.date,
      paywalled: post.paywalled || raw.paywalled,
      via: raw.via,
      status: "ready",
      error: undefined,
      wordCount: wordCount(markdown),
      imageCount: ok,
    },
    content: { html: cleaned.html, markdown },
  };
}
