/**
 * Finding posts without the agent, for when there's no API key: size up the
 * site and run the one collector that fits. It reaches the whole archive of a
 * Substack, a WordPress site with its API on, or a Blogger blog; elsewhere it
 * only gets what the feed carries (often the latest 10–20 posts), and the
 * summary says so.
 */
import type { DiscoveryResult, DiscoverySink } from "./agent";
import { probeSite } from "./probe";
import { collectSubstack } from "./substack";
import { collectWordPress } from "./wordpress";
import { collectFeed } from "./feeds";
import { siteRoot } from "./urls";
import { log } from "../log";

export async function collectDirect(url: string, sink: DiscoverySink, signal: AbortSignal): Promise<DiscoveryResult> {
  const progress = (m: string) => sink.progress(m);
  progress("Looking at the site…");
  const report = await probeSite(url, signal);
  if (report.platform !== "generic") sink.setPlatform(report.platform);
  if (report.title) sink.setName(report.title);

  let label = "";
  let res: { posts: { url: string }[]; note: string } | null = null;
  if (report.platform === "substack") {
    label = "Substack archive";
    const r = await collectSubstack(siteRoot(report.finalUrl), { signal, onProgress: progress });
    sink.addPosts(r.posts);
    res = r;
  } else if (report.wordpressRestRoot) {
    label = "WordPress API";
    sink.setPlatform("wordpress");
    const r = await collectWordPress(report.wordpressRestRoot, { signal, onProgress: progress });
    sink.addPosts(r.posts);
    res = r;
  } else if (report.feeds.length) {
    const blogger = report.platform === "blogger";
    label = blogger ? "Blogger feed" : "Feed";
    const r = await collectFeed(report.feeds[0], { pages: blogger ? 60 : 1, signal, onProgress: progress });
    sink.addPosts(r.posts);
    res = r;
  }
  if (!res) {
    throw new Error(
      "This site has no feed or archive API the app can read on its own. Add an Anthropic API key in Settings so the agent can find the posts, or add them by URL.",
    );
  }
  const total = sink.listPosts().length;
  const partial = label === "Feed";
  const summary = [
    `${label}: ${res.posts.length} posts found; the list holds ${total}.`,
    partial ? "A feed usually holds only the latest posts — with an API key the agent can look for the rest of the archive." : "",
    res.note,
  ]
    .filter(Boolean)
    .join(" ");
  log.info("discover", summary);
  return { summary, turns: 0, inputTokens: 0, outputTokens: 0 };
}
