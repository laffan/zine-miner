/**
 * One post: the cleaned HTML as the site published it, and the Markdown the
 * booklet is set from — side by side, or either alone. The Markdown is
 * editable; edits save as you type and mark the post as hand-edited.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { useStore } from "../store";
import { getContent, getImage } from "../platform/db";
import { storedImageUrl } from "../extract/images";
import type { Post, PostContent, Source } from "../types";
import { Icon } from "./icons";
import { openExternal } from "../platform/env";

/** Links inside a post open outside the app instead of replacing it. */
function followLink(e: React.MouseEvent) {
  const a = (e.target as HTMLElement).closest("a[href]");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href") ?? "";
  if (/^https?:/i.test(href)) void openExternal(href);
}

const VIA_LABEL: Record<string, string> = {
  api: "platform API",
  feed: "feed",
  page: "the post's page",
  claude: "Claude web fetch (text only)",
  manual: "added by hand",
};

export function PostView() {
  const project = useStore((s) => s.project)!;
  const postId = useStore((s) => s.selectedPostId);
  const sourceId = useStore((s) => s.selectedSourceId);
  const post = postId ? project.posts[postId] : undefined;
  if (post) return <PostDetail key={post.id} post={post} source={project.sources.find((s) => s.id === post.sourceId)} />;
  const source = project.sources.find((s) => s.id === sourceId);
  return source ? <SourceOverview source={source} /> : <Welcome />;
}

function Welcome() {
  const project = useStore((s) => s.project)!;
  return (
    <div className="empty-state">
      <h1>Zine Miner</h1>
      <p>Turn the posts of a blog or Substack into a booklet you can print and fold.</p>
      <ol>
        <li>
          <strong>Add a source</strong> in the list on the left. The agent finds its posts; each one is then downloaded and converted to Markdown, pictures included.
        </li>
        <li>
          <strong>Check and arrange</strong> the posts: open one to compare the original HTML with its Markdown, drag to reorder, × to leave one out.
        </li>
        <li>
          <strong>Booklet</strong> (top) shows the pages; change paper, type and layout there.
        </li>
        <li>
          <strong>Export</strong> makes the PDF — imposed for saddle stitching, or in reading order.
        </li>
      </ol>
      {project.sources.length > 0 && <p className="muted">Pick a post on the left to see it here.</p>}
    </div>
  );
}

function SourceOverview({ source }: { source: Source }) {
  const posts = useStore((s) => s.project!.posts);
  const job = useStore((s) => s.jobs[source.id]);
  const discover = useStore((s) => s.discover);
  const extract = useStore((s) => s.extract);
  const list = source.postIds.map((id) => posts[id]).filter(Boolean);
  const count = (st: Post["status"]) => list.filter((p) => p.status === st).length;
  const words = list.reduce((a, p) => a + (p.wordCount ?? 0), 0);
  return (
    <div className="overview">
      <h1>{source.name}</h1>
      <p className="muted">{source.url}</p>
      <dl className="stats">
        <div>
          <dt>Posts</dt>
          <dd>{list.length}</dd>
        </div>
        <div>
          <dt>Ready</dt>
          <dd>{count("ready")}</dd>
        </div>
        <div>
          <dt>Waiting</dt>
          <dd>{count("pending") + count("fetching")}</dd>
        </div>
        <div>
          <dt>Failed</dt>
          <dd>{count("error")}</dd>
        </div>
        <div>
          <dt>Words</dt>
          <dd>{words.toLocaleString()}</dd>
        </div>
      </dl>
      {source.agentSummary && (
        <blockquote className="agent-summary">
          <strong>What the agent found</strong>
          <p>{source.agentSummary}</p>
        </blockquote>
      )}
      {source.instructions && (
        <p>
          <span className="muted">Instructions:</span> {source.instructions}
        </p>
      )}
      {source.error && <p className="error">{source.error}</p>}
      <div className="row">
        <button className="btn primary" disabled={!!job} onClick={() => void discover(source.id)}>
          {list.length ? "Find more posts" : "Find posts"}
        </button>
        <button className="btn" disabled={!!job || !count("pending")} onClick={() => void extract(source.id)}>
          Download pending
        </button>
        {job && <span className="small muted">{job.progress}</span>}
      </div>
    </div>
  );
}

/** Swaps picture addresses for the copies stored on this device, so the HTML view works offline. */
function useLocalImages(html: string, version: number): string {
  const [out, setOut] = useState(html);
  useEffect(() => {
    let alive = true;
    setOut(html);
    const urls = Array.from(html.matchAll(/<img[^>]+src="([^"]+)"/g), (m) => m[1].replace(/&amp;/g, "&"));
    if (!urls.length) return;
    void (async () => {
      let next = html;
      for (const u of new Set(urls)) {
        const img = await getImage(u);
        if (img) next = next.split(`src="${u.replace(/&/g, "&amp;")}"`).join(`src="${storedImageUrl(img)}"`);
      }
      if (alive) setOut(next);
    })();
    return () => {
      alive = false;
    };
  }, [html, version]);
  return out;
}

function PostDetail({ post, source }: { post: Post; source?: Source }) {
  const postView = useStore((s) => s.postView);
  const version = useStore((s) => s.contentVersion[post.id] ?? 0);
  const updatePost = useStore((s) => s.updatePost);
  const saveMarkdown = useStore((s) => s.saveMarkdown);
  const extract = useStore((s) => s.extract);
  const removePosts = useStore((s) => s.removePosts);
  const [content, setContent] = useState<PostContent | null | undefined>(undefined);
  const [md, setMd] = useState("");
  const [saved, setSaved] = useState<"saved" | "saving" | "dirty">("saved");
  const lastSaved = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [title, setTitle] = useState(post.title);
  useEffect(() => setTitle(post.title), [post.title]);

  useEffect(() => {
    let alive = true;
    void getContent(post.id).then((c) => {
      if (!alive) return;
      setContent(c ?? null);
      const text = c?.markdown ?? "";
      // Don't clobber what's being typed with the copy that was just saved.
      if (text !== lastSaved.current || !md) {
        setMd(text);
        lastSaved.current = text;
        setSaved("saved");
      }
    });
    return () => {
      alive = false;
    };
  }, [post.id, version, post.status]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const onEdit = (value: string) => {
    setMd(value);
    setSaved("dirty");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setSaved("saving");
      lastSaved.current = value;
      await saveMarkdown(post.id, value);
      setSaved("saved");
    }, 700);
  };

  const cleanHtml = useMemo(
    () => (content?.html ? (DOMPurify.sanitize(content.html, { FORBID_TAGS: ["style", "form"], FORBID_ATTR: ["style"] }) as string) : ""),
    [content?.html],
  );
  const html = useLocalImages(cleanHtml, version);

  const reextract = () => {
    if (post.edited && !confirm("This post's Markdown was edited by hand. Download it again and lose the edits?")) return;
    void extract(post.sourceId, { postIds: [post.id] });
  };

  const meta = [
    post.author,
    post.date ? new Date(post.date).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) : "",
    source?.name,
    post.wordCount ? `${post.wordCount.toLocaleString()} words` : "",
    post.imageCount ? `${post.imageCount} picture${post.imageCount === 1 ? "" : "s"}` : "",
    post.via ? `via ${VIA_LABEL[post.via] ?? post.via}` : "",
  ].filter(Boolean);

  return (
    <div className="post-detail">
      <header className="post-head">
        <input
          className="post-title-input"
          value={title}
          aria-label="Post title"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() && title !== post.title && updatePost(post.id, { title: title.trim(), titleGuessed: false })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
        <div className="post-meta small muted">
          {meta.join(" · ")}
          {post.edited && <span className="tag">edited</span>}
          {post.paywalled && <span className="tag warn">paywalled — the text may stop early</span>}
        </div>
        <div className="post-actions">
          <a
            className="btn small"
            href={post.url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => {
              e.preventDefault();
              void openExternal(post.url);
            }}
          >
            <Icon.external /> Original
          </a>
          <button className="btn small" onClick={reextract} disabled={post.status === "fetching"}>
            {post.status === "ready" ? "Download again" : "Download"}
          </button>
          <button className="btn small danger" onClick={() => void removePosts([post.id])}>
            Remove
          </button>
          <span className="spacer" />
          {postView !== "html" && <span className={`save-state small ${saved}`}>{saved === "saved" ? "Saved" : saved === "saving" ? "Saving…" : "Editing"}</span>}
        </div>
        {post.status === "error" && <p className="error small">Download failed: {post.error}</p>}
        {(post.status === "pending" || post.status === "fetching") && (
          <p className="small muted">{post.status === "fetching" ? "Downloading…" : "Waiting to be downloaded."}</p>
        )}
      </header>
      {content === undefined ? (
        <div className="muted pad">Loading…</div>
      ) : (
        <div className={`panes ${postView}`}>
          {postView !== "markdown" && (
            <section className="pane html-pane" aria-label="HTML">
              <div className="pane-label">HTML</div>
              {html ? (
                <article className="article" onClick={followLink} dangerouslySetInnerHTML={{ __html: html }} />
              ) : (
                <p className="muted pad">No HTML yet.</p>
              )}
            </section>
          )}
          {postView !== "html" && (
            <section className="pane md-pane" aria-label="Markdown">
              <div className="pane-label">Markdown</div>
              <textarea
                className="md-editor"
                value={md}
                spellCheck={false}
                onChange={(e) => onEdit(e.target.value)}
                placeholder={post.status === "ready" ? "" : "The Markdown appears here once the post is downloaded."}
              />
            </section>
          )}
        </div>
      )}
    </div>
  );
}
