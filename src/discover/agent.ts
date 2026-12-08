/**
 * The post-finding agent. Claude runs a tool loop over this device's network
 * (so it works the same in the app and, with a proxy, on GitHub Pages):
 * it sizes up the site, picks the collector that reaches the whole archive,
 * falls back to reading archive pages and following pagination, trims the list
 * to the user's instructions, and test-extracts a post or two to make sure the
 * text will come out whole. It never writes a word of any post — the list it
 * builds holds addresses and titles, and extraction is done by code.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { AppSettings } from "../platform/appSettings";
import { canReadAnySite } from "../platform/net";
import { claudeClient, describeApiError, modelExtras } from "../ai/claude";
import { log, errorMessage } from "../log";
import type { Platform } from "../types";
import type { Candidate } from "./candidate";
import { probeSite, readPage } from "./probe";
import { collectSubstack } from "./substack";
import { collectWordPress } from "./wordpress";
import { collectFeed } from "./feeds";
import { collectSitemap } from "./sitemap";
import { normalizeUrl, siteRoot, titleFromUrl, truncate } from "./urls";

/** How the agent touches the source's post list (implemented by the store). */
export interface DiscoverySink {
  listPosts(): { url: string; title: string; date?: string }[];
  addPosts(cands: Candidate[]): { added: number; duplicates: number; skippedRemoved: number };
  removePosts(match: (p: { url: string; title: string; date?: string }) => boolean): number;
  setPlatform(p: Platform): void;
  setName(name: string): void;
  setContentSelector(selector: string | undefined): void;
  testExtract(url: string, selector?: string): Promise<string>;
  progress(message: string): void;
}

export interface DiscoveryResult {
  summary: string;
  turns: number;
  inputTokens: number;
  outputTokens: number;
}

const SYSTEM = `You are the post-finding agent inside Zine Miner, an app that turns the posts of a blog, newsletter or Substack into a printed booklet.

Your job: build the list of posts published at the source the user names, following their instructions (date range, sections, how many, what to skip). The app extracts each post's text itself afterwards; you never write, summarise or retype post content, and you never invent URLs — only use addresses that appeared in tool results.

How to work:
1. Call probe_site first. It reports the platform, feeds, sitemaps and which APIs answer.
2. Prefer a bulk collector that reaches the whole archive:
   - collect_substack for Substack (any domain where the archive API answers),
   - collect_wordpress for WordPress (REST API),
   - collect_sitemap for most other sites — pass include_pattern / exclude_pattern (regular expressions on the URL) so only posts get in, not tag, category, author, about or page URLs. If you are unsure of the pattern, read the sitemap first with read_page.
   - collect_feed is useful when a feed carries the full archive (Blogger, some WordPress feeds with pages > 1); most feeds only hold the latest 10–20 posts.
3. If no collector reaches the archive, read the archive or home page with read_page, follow its pagination ("Older posts", page/2, ?page=2 …) and add the posts you find with add_posts.
4. Check the result with list_posts. Remove what isn't a post or what the user's instructions exclude, with remove_posts (it can filter by URL or title pattern, by date, or keep only the latest N).
5. Run test_extract on one or two posts. If the text is wrong (navigation, comments, a teaser instead of the article), find a CSS selector for the article body (read_page shows the page's structure poorly, so try likely selectors such as "article", ".post-content", ".entry-content", "main") and confirm it with test_extract before set_content_selector.
6. Call finish with a two- or three-sentence summary for the user: how many posts, from when to when, anything they should know (paywalled posts, posts skipped).

Be economical: one collector that covers the archive is enough. Don't re-read pages you have already read. Collectors add posts to the list themselves; add_posts is only for posts you found by reading pages.`;

const WEB_FETCH_NOTE = `

This copy of the app runs in a web browser without a proxy, so read_page and the collectors fail on most sites with a cross-origin error. When that happens, use the web_fetch tool to read the page instead (it returns text, not links, so look for post titles and URLs in it), then add_posts.`;

type Input = Record<string, unknown>;

function str(input: Input, key: string, required = false): string | undefined {
  const v = input[key];
  if (typeof v === "string" && v.trim()) return v.trim();
  if (required) throw new Error(`missing "${key}"`);
  return undefined;
}

function num(input: Input, key: string): number | undefined {
  const v = input[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "probe_site",
    description: "Size up a site: platform (substack, wordpress, ghost, blogger, …), feeds, sitemaps, and which post APIs answer. Call this first.",
    input_schema: { type: "object", properties: { url: { type: "string", description: "The site or any page on it." } }, required: ["url"] },
  },
  {
    name: "read_page",
    description: "Fetch a page and return its title, pagination hints, headings and links (same-site first, each tagged [heading]/[article]/[nav] by where it sits), plus a short text excerpt. JSON, XML and feeds are returned raw (truncated).",
    input_schema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
  },
  {
    name: "collect_substack",
    description: "Collect every post from a Substack publication's archive API (with full text). Adds them to the list and returns counts, date range and a sample.",
    input_schema: {
      type: "object",
      properties: {
        base_url: { type: "string", description: "Publication origin, e.g. https://example.substack.com or its custom domain." },
        max_posts: { type: "integer", description: "Stop after this many (newest first). Omit for all." },
      },
      required: ["base_url"],
    },
  },
  {
    name: "collect_wordpress",
    description: "Collect posts through a WordPress REST API root (with full text). Adds them to the list.",
    input_schema: {
      type: "object",
      properties: {
        rest_root: { type: "string", description: "e.g. https://example.com/wp-json/ (from probe_site)." },
        max_posts: { type: "integer" },
      },
      required: ["rest_root"],
    },
  },
  {
    name: "collect_feed",
    description: "Collect the items of an RSS or Atom feed. pages > 1 follows WordPress (?paged=) and Blogger (start-index) paging. Adds them to the list.",
    input_schema: {
      type: "object",
      properties: { feed_url: { type: "string" }, pages: { type: "integer", description: "How many feed pages to follow (default 1)." } },
      required: ["feed_url"],
    },
  },
  {
    name: "collect_sitemap",
    description: "Collect URLs from a sitemap (or sitemap index), filtered by regular expressions on the URL. Titles are guessed from URLs until extraction. Adds them to the list.",
    input_schema: {
      type: "object",
      properties: {
        sitemap_url: { type: "string" },
        include_pattern: { type: "string", description: "Regex a post URL must match, e.g. /\\d{4}/\\d{2}/ or /posts?/" },
        exclude_pattern: { type: "string", description: "Regex for URLs to leave out, e.g. /(tag|category|author|page)/" },
        max_posts: { type: "integer" },
      },
      required: ["sitemap_url"],
    },
  },
  {
    name: "add_posts",
    description: "Add posts you found by reading pages. Duplicates and posts the user removed earlier are skipped.",
    input_schema: {
      type: "object",
      properties: {
        posts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              url: { type: "string" },
              title: { type: "string" },
              date: { type: "string", description: "Publication date if shown (any format)." },
              author: { type: "string" },
            },
            required: ["url", "title"],
          },
        },
      },
      required: ["posts"],
    },
  },
  {
    name: "remove_posts",
    description: "Remove posts from the list. All given criteria are combined with OR, except keep_latest which keeps only the N newest dated posts.",
    input_schema: {
      type: "object",
      properties: {
        urls: { type: "array", items: { type: "string" } },
        url_pattern: { type: "string", description: "Regex on the URL." },
        title_pattern: { type: "string", description: "Regex on the title (case-insensitive)." },
        before: { type: "string", description: "Remove posts dated before this ISO date." },
        after: { type: "string", description: "Remove posts dated after this ISO date." },
        keep_latest: { type: "integer" },
      },
    },
  },
  {
    name: "list_posts",
    description: "Show the current list: count, date range, and posts (index, date, title, url).",
    input_schema: {
      type: "object",
      properties: {
        offset: { type: "integer" },
        limit: { type: "integer", description: "Default 60." },
        title_pattern: { type: "string", description: "Only show posts whose title matches this regex." },
      },
    },
  },
  {
    name: "test_extract",
    description: "Run the app's extraction on one post and report the title, word count, picture count and the start of the Markdown — to check the article text comes out whole. Optionally try a CSS selector for the article body.",
    input_schema: {
      type: "object",
      properties: { url: { type: "string" }, selector: { type: "string" } },
      required: ["url"],
    },
  },
  {
    name: "set_content_selector",
    description: "Save a CSS selector for this source's article body, used for every post extracted from pages. Pass an empty string to go back to automatic extraction.",
    input_schema: { type: "object", properties: { selector: { type: "string" } }, required: ["selector"] },
  },
  {
    name: "finish",
    description: "End the run with a short summary for the user.",
    input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
  },
];

function dateRange(list: { date?: string }[]): string {
  const dates = list.map((p) => p.date).filter((d): d is string => !!d).sort();
  if (!dates.length) return "no dates";
  return `${dates[0].slice(0, 10)} → ${dates[dates.length - 1].slice(0, 10)} (${dates.length}/${list.length} dated)`;
}

function collected(sink: DiscoverySink, label: string, res: { posts: Candidate[]; note: string }): string {
  const r = sink.addPosts(res.posts);
  const sample = res.posts.slice(0, 8).map((p) => `- ${p.date?.slice(0, 10) ?? "?"} ${p.title} → ${p.url}`).join("\n");
  const full = res.posts.filter((p) => p.html).length;
  return [
    `${label}: found ${res.posts.length}; added ${r.added}, ${r.duplicates} already listed, ${r.skippedRemoved} previously removed by the user.`,
    `Dates: ${dateRange(res.posts)}. Full text included for ${full}.`,
    res.note ? `Notes: ${res.note}` : "",
    `List now holds ${sink.listPosts().length} posts.`,
    sample ? `Sample:\n${sample}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function regexOrThrow(p: string): RegExp {
  try {
    return new RegExp(p, "i");
  } catch {
    throw new Error(`invalid regular expression: ${p}`);
  }
}

async function runTool(name: string, input: Input, sink: DiscoverySink, signal: AbortSignal): Promise<string> {
  const progress = (m: string) => sink.progress(m);
  switch (name) {
    case "probe_site": {
      const r = await probeSite(str(input, "url", true)!, signal);
      if (r.platform !== "generic") sink.setPlatform(r.platform);
      if (r.title) sink.setName(r.title);
      return JSON.stringify(r, null, 1);
    }
    case "read_page":
      return readPage(str(input, "url", true)!, signal);
    case "collect_substack": {
      const base = siteRoot(str(input, "base_url", true)!);
      sink.setPlatform("substack");
      return collected(sink, "Substack archive", await collectSubstack(base, { max: num(input, "max_posts"), signal, onProgress: progress }));
    }
    case "collect_wordpress": {
      sink.setPlatform("wordpress");
      return collected(sink, "WordPress API", await collectWordPress(str(input, "rest_root", true)!, { max: num(input, "max_posts"), signal, onProgress: progress }));
    }
    case "collect_feed":
      return collected(sink, "Feed", await collectFeed(str(input, "feed_url", true)!, { pages: num(input, "pages"), signal, onProgress: progress }));
    case "collect_sitemap":
      return collected(
        sink,
        "Sitemap",
        await collectSitemap(str(input, "sitemap_url", true)!, {
          include: str(input, "include_pattern"),
          exclude: str(input, "exclude_pattern"),
          max: num(input, "max_posts"),
          signal,
          onProgress: progress,
        }),
      );
    case "add_posts": {
      const raw = Array.isArray(input.posts) ? (input.posts as Input[]) : [];
      const cands: Candidate[] = [];
      for (const p of raw) {
        const url = typeof p.url === "string" ? normalizeUrl(p.url) : null;
        if (!url) continue;
        const title = typeof p.title === "string" && p.title.trim() ? p.title.trim() : titleFromUrl(url);
        const d = typeof p.date === "string" ? new Date(p.date) : null;
        cands.push({
          url,
          title,
          titleGuessed: !(typeof p.title === "string" && p.title.trim()),
          date: d && !Number.isNaN(d.getTime()) ? d.toISOString() : undefined,
          author: typeof p.author === "string" ? p.author : undefined,
        });
      }
      const r = sink.addPosts(cands);
      return `Added ${r.added}; ${r.duplicates} already listed; ${r.skippedRemoved} previously removed by the user. List now holds ${sink.listPosts().length} posts.`;
    }
    case "remove_posts": {
      const urls = new Set(
        (Array.isArray(input.urls) ? input.urls : []).map((u) => (typeof u === "string" ? normalizeUrl(u) : null)).filter(Boolean) as string[],
      );
      const urlRe = str(input, "url_pattern") ? regexOrThrow(str(input, "url_pattern")!) : null;
      const titleRe = str(input, "title_pattern") ? regexOrThrow(str(input, "title_pattern")!) : null;
      const before = str(input, "before") ? new Date(str(input, "before")!).toISOString() : null;
      const after = str(input, "after") ? new Date(str(input, "after")!).toISOString() : null;
      let removed = sink.removePosts(
        (p) =>
          urls.has(normalizeUrl(p.url) ?? p.url) ||
          (!!urlRe && urlRe.test(p.url)) ||
          (!!titleRe && titleRe.test(p.title)) ||
          (!!before && !!p.date && p.date < before) ||
          (!!after && !!p.date && p.date > after),
      );
      const keep = num(input, "keep_latest");
      if (keep !== undefined && keep >= 0) {
        const newest = new Set(
          sink
            .listPosts()
            .filter((p) => p.date)
            .sort((a, b) => (b.date! > a.date! ? 1 : -1))
            .slice(0, keep)
            .map((p) => p.url),
        );
        removed += sink.removePosts((p) => !newest.has(p.url));
      }
      return `Removed ${removed}. List now holds ${sink.listPosts().length} posts (${dateRange(sink.listPosts())}).`;
    }
    case "list_posts": {
      let list = sink.listPosts().map((p, i) => ({ ...p, i }));
      const tp = str(input, "title_pattern");
      if (tp) {
        const re = regexOrThrow(tp);
        list = list.filter((p) => re.test(p.title));
      }
      const offset = num(input, "offset") ?? 0;
      const limit = Math.min(num(input, "limit") ?? 60, 200);
      const rows = list.slice(offset, offset + limit).map((p) => `${p.i}. ${p.date?.slice(0, 10) ?? "????-??-??"} ${p.title} → ${p.url}`);
      return `${list.length} posts; ${dateRange(list)}. Showing ${offset}–${offset + rows.length}:\n${rows.join("\n")}`;
    }
    case "test_extract":
      return sink.testExtract(str(input, "url", true)!, str(input, "selector"));
    case "set_content_selector": {
      const sel = typeof input.selector === "string" ? input.selector.trim() : "";
      if (sel) {
        try {
          document.createDocumentFragment().querySelector(sel);
        } catch {
          throw new Error(`invalid CSS selector: ${sel}`);
        }
      }
      sink.setContentSelector(sel || undefined);
      return sel ? `Saved content selector "${sel}".` : "Cleared the content selector; extraction is automatic again.";
    }
    default:
      throw new Error(`unknown tool ${name}`);
  }
}

function brief(input: unknown): string {
  const s = JSON.stringify(input);
  return s.length > 160 ? s.slice(0, 160) + "…" : s;
}

export async function runDiscovery(
  settings: AppSettings,
  source: { url: string; instructions: string; existingCount: number },
  sink: DiscoverySink,
  signal: AbortSignal,
): Promise<DiscoveryResult> {
  const client = claudeClient(settings);
  const serverFetch = !canReadAnySite();
  const tools: Anthropic.Beta.BetaToolUnion[] = [...TOOLS];
  if (serverFetch) tools.push({ type: "web_fetch_20260318", name: "web_fetch", max_uses: 20 });

  const intro = [
    `Source: ${source.url}`,
    `Instructions from the user: ${source.instructions.trim() || "none — collect every post."}`,
    source.existingCount
      ? `The list already holds ${source.existingCount} posts from an earlier run; add what's missing and apply the instructions to the whole list.`
      : "The list is empty.",
  ].join("\n");
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: intro }];
  const result: DiscoveryResult = { summary: "", turns: 0, inputTokens: 0, outputTokens: 0 };

  for (let turn = 0; turn < settings.maxTurns; turn++) {
    if (signal.aborted) throw new Error("cancelled");
    result.turns = turn + 1;
    sink.progress(`Agent turn ${turn + 1}…`);
    const started = performance.now();
    let res: Anthropic.Beta.BetaMessage;
    try {
      res = await client.beta.messages.create(
        {
          model: settings.model,
          max_tokens: 16000,
          system: SYSTEM + (serverFetch ? WEB_FETCH_NOTE : ""),
          tools,
          messages,
          cache_control: { type: "ephemeral" },
          thinking: { type: "adaptive", display: "summarized" },
          output_config: { effort: settings.effort },
          ...modelExtras(settings.model),
        },
        { signal },
      );
    } catch (e) {
      if (signal.aborted) throw new Error("cancelled");
      throw new Error(describeApiError(e));
    }
    const u = res.usage;
    result.inputTokens += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    result.outputTokens += u.output_tokens ?? 0;
    log.info(
      "agent",
      `turn ${turn + 1}: ${((performance.now() - started) / 1000).toFixed(1)}s, ${u.input_tokens} in (+${u.cache_read_input_tokens ?? 0} cached), ${u.output_tokens} out, stop=${res.stop_reason}`,
    );

    for (const block of res.content) {
      if (block.type === "thinking" && block.thinking.trim()) log.agent("agent", block.thinking.trim().slice(0, 600));
      if (block.type === "text" && block.text.trim()) log.agent("agent", block.text.trim());
      if (block.type === "fallback") log.warn("agent", `${block.from.model} declined; continued on ${block.to.model}`);
    }

    if (res.stop_reason === "refusal") throw new Error("The model declined to continue with this source.");
    if (res.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: res.content });
      continue;
    }
    const calls = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (!calls.length) {
      result.summary ||= res.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      if (res.stop_reason === "max_tokens") log.warn("agent", "the model ran out of output tokens");
      return result;
    }
    if (res.stop_reason === "max_tokens") throw new Error("The model's reply was cut off mid tool call; try again.");

    messages.push({ role: "assistant", content: res.content });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    let finished = false;
    for (const call of calls) {
      const input = (call.input ?? {}) as Input;
      if (call.name === "finish") {
        result.summary = typeof input.summary === "string" ? input.summary : "";
        finished = true;
        results.push({ type: "tool_result", tool_use_id: call.id, content: "ok" });
        continue;
      }
      log.info("agent", `→ ${call.name} ${brief(input)}`);
      try {
        const out = await runTool(call.name, input, sink, signal);
        results.push({ type: "tool_result", tool_use_id: call.id, content: truncate(out, 30_000) });
      } catch (e) {
        if (signal.aborted) throw new Error("cancelled");
        const msg = errorMessage(e);
        log.warn("agent", `${call.name} failed: ${msg}`);
        results.push({ type: "tool_result", tool_use_id: call.id, content: msg, is_error: true });
      }
    }
    if (finished) return result;
    messages.push({ role: "user", content: results });
  }
  result.summary ||= `Stopped after ${settings.maxTurns} turns (the limit in Settings).`;
  return result;
}
