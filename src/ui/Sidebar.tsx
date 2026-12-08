/**
 * Sources with their posts underneath. Both lists reorder by dragging the
 * grip (posts can move between sources too); posts are removed with ×, and
 * added by URL at the foot of each source.
 */
import { useMemo, useState, type CSSProperties } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useStore } from "../store";
import type { Post, Source } from "../types";
import { Icon } from "./icons";
import { canReadAnySite } from "../platform/net";

const PLATFORM_LABEL: Record<string, string> = {
  substack: "Substack",
  wordpress: "WordPress",
  ghost: "Ghost",
  blogger: "Blogger",
  medium: "Medium",
  tumblr: "Tumblr",
  rss: "Feed",
  generic: "Website",
};

export function Sidebar() {
  const project = useStore((s) => s.project)!;
  const moveSource = useStore((s) => s.moveSource);
  const movePost = useStore((s) => s.movePost);
  const [adding, setAdding] = useState(project.sources.length === 0);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const sourceOf = (overId: string): { sourceId: string; index: number } | null => {
    if (overId.startsWith("p:")) {
      const post = project.posts[overId.slice(2)];
      if (!post) return null;
      const src = project.sources.find((s) => s.id === post.sourceId);
      return src ? { sourceId: src.id, index: src.postIds.indexOf(post.id) } : null;
    }
    const id = overId.replace(/^(s|drop):/, "");
    const src = project.sources.find((s) => s.id === id);
    return src ? { sourceId: src.id, index: src.postIds.length } : null;
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const a = String(active.id);
    const o = String(over.id);
    if (a.startsWith("s:")) {
      const target = sourceOf(o);
      if (!target) return;
      moveSource(a.slice(2), project.sources.findIndex((s) => s.id === target.sourceId));
    } else if (a.startsWith("p:")) {
      const target = sourceOf(o);
      if (!target) return;
      movePost(a.slice(2), target.sourceId, target.index);
    }
  };

  const readyCount = Object.values(project.posts).filter((p) => p.status === "ready").length;

  return (
    <aside className="sidebar" aria-label="Sources and posts">
      <div className="sidebar-head">
        <h2>Sources</h2>
        <span className="muted small">{readyCount} ready</span>
        <span className="spacer" />
        <button className={`btn small ${adding ? "on" : ""}`} onClick={() => setAdding((a) => !a)}>
          <Icon.plus /> Add
        </button>
      </div>
      {adding && <AddSource onDone={() => setAdding(false)} />}
      {project.sources.length === 0 && !adding && (
        <p className="muted pad">Add a blog or Substack to start collecting its posts.</p>
      )}
      <div className="source-list">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={project.sources.map((s) => `s:${s.id}`)} strategy={verticalListSortingStrategy}>
            {project.sources.map((s) => (
              <SourceBlock key={s.id} source={s} posts={project.posts} />
            ))}
          </SortableContext>
        </DndContext>
      </div>
    </aside>
  );
}

function AddSource({ onDone }: { onDone: () => void }) {
  const addSource = useStore((s) => s.addSource);
  const discover = useStore((s) => s.discover);
  const hasKey = useStore((s) => !!s.settings.apiKey.trim());
  const hasProxy = useStore((s) => !!s.settings.proxyUrl.trim());
  const setUi = useStore((s) => s.setUi);
  const [url, setUrl] = useState("");
  const [instructions, setInstructions] = useState("");
  const [error, setError] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const id = addSource(url, instructions);
    if (!id) {
      setError("That doesn't look like a web address.");
      return;
    }
    setUrl("");
    setInstructions("");
    setError("");
    onDone();
    void discover(id);
  };

  return (
    <form className="add-source" onSubmit={submit}>
      <input
        type="text"
        inputMode="url"
        autoCapitalize="off"
        autoCorrect="off"
        placeholder="example.substack.com or blog address"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        required
        autoFocus
      />
      <textarea
        rows={2}
        placeholder="Optional instructions for the agent — “only 2023”, “skip podcast episodes”, “the 20 most recent”…"
        value={instructions}
        onChange={(e) => setInstructions(e.target.value)}
        disabled={!hasKey}
      />
      {error && <div className="error small">{error}</div>}
      {!hasKey && (
        <div className="hint small">
          Without an API key, posts are collected from the site's archive API or feed only.{" "}
          <button type="button" className="link" onClick={() => setUi({ settingsOpen: true })}>
            Add a key
          </button>{" "}
          to let the agent find them anywhere and follow your instructions.
        </div>
      )}
      {!canReadAnySite() && !hasProxy && (
        <div className="hint small warn">
          In the browser, most sites can't be read without a CORS proxy.{" "}
          <button type="button" className="link" onClick={() => setUi({ settingsOpen: true })}>
            Set one up
          </button>
          {hasKey ? " — or the agent will fall back to reading text through Claude (no pictures)." : "."}
        </div>
      )}
      <div className="row">
        <button className="btn primary" type="submit">
          Find posts
        </button>
        <button className="btn" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function SourceBlock({ source, posts }: { source: Source; posts: Record<string, Post> }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: `s:${source.id}` });
  const { setNodeRef: setDropRef } = useDroppable({ id: `drop:${source.id}` });
  const job = useStore((s) => s.jobs[source.id]);
  const updateSource = useStore((s) => s.updateSource);
  const selectedSourceId = useStore((s) => s.selectedSourceId);
  const selectSource = useStore((s) => s.selectSource);
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const list = useMemo(() => source.postIds.map((id) => posts[id]).filter(Boolean), [source.postIds, posts]);
  const ready = list.filter((p) => p.status === "ready").length;
  const failed = list.filter((p) => p.status === "error").length;
  const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.6 : 1 };
  const open = !source.collapsed;

  return (
    <section ref={setNodeRef} style={style} className={`source ${selectedSourceId === source.id ? "selected" : ""}`}>
      <div className="source-head">
        <button ref={setActivatorNodeRef} className="grip" aria-label={`Drag ${source.name}`} {...attributes} {...listeners}>
          <Icon.grip />
        </button>
        <button className="chev" aria-label={open ? "Collapse" : "Expand"} onClick={() => updateSource(source.id, { collapsed: open })}>
          <Icon.chevron open={open} />
        </button>
        <button className="source-title" onClick={() => selectSource(source.id)}>
          <span className="name">{source.name}</span>
          <span className="meta">
            {PLATFORM_LABEL[source.platform] ?? source.platform} · {ready}/{list.length}
            {failed ? ` · ${failed} failed` : ""}
          </span>
        </button>
        <button className="icon-btn" aria-label="Source actions" onClick={() => setMenu((m) => !m)}>
          <Icon.more />
        </button>
        {menu && <SourceMenu source={source} onClose={() => setMenu(false)} onEdit={() => setEditing(true)} />}
      </div>
      {job && (
        <div className="job">
          <span className="spinner" aria-hidden="true" />
          <span className="small">{job.progress}</span>
          <button className="btn small" onClick={() => useStore.getState().cancel(source.id)}>
            Stop
          </button>
        </div>
      )}
      {source.error && !job && <div className="error small pad-x">{source.error}</div>}
      {editing && <SourceEditor source={source} onClose={() => setEditing(false)} />}
      {open && (
        <div ref={setDropRef} className="post-list">
          {source.agentSummary && <p className="summary small muted">{source.agentSummary}</p>}
          <SortableContext items={list.map((p) => `p:${p.id}`)} strategy={verticalListSortingStrategy}>
            {list.map((p) => (
              <PostRow key={p.id} post={p} />
            ))}
          </SortableContext>
          {!list.length && !job && <p className="muted small pad-x">No posts yet.</p>}
          <AddPost sourceId={source.id} />
        </div>
      )}
    </section>
  );
}

function SourceMenu({ source, onClose, onEdit }: { source: Source; onClose: () => void; onEdit: () => void }) {
  const st = useStore.getState();
  const running = !!useStore((s) => s.jobs[source.id]);
  const posts = useStore((s) => s.project!.posts);
  const failed = source.postIds.filter((id) => posts[id]?.status === "error");
  const pending = source.postIds.filter((id) => posts[id]?.status === "pending");
  const act = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <>
      <div className="menu-scrim" onClick={onClose} />
      <div className="menu" role="menu">
        <button role="menuitem" disabled={running} onClick={act(() => void st.discover(source.id))}>
          {source.postIds.length ? "Find more posts" : "Find posts"}
        </button>
        <button role="menuitem" disabled={running || !pending.length} onClick={act(() => void st.extract(source.id))}>
          Download pending ({pending.length})
        </button>
        <button role="menuitem" disabled={running || !failed.length} onClick={act(() => void st.extract(source.id, { postIds: failed }))}>
          Retry failed ({failed.length})
        </button>
        <button
          role="menuitem"
          disabled={running || !source.postIds.length}
          onClick={act(() => {
            const edited = source.postIds.filter((id) => posts[id]?.edited).length;
            if (edited && !confirm(`${edited} post(s) were edited by hand. Download everything again and lose those edits?`)) return;
            void st.extract(source.id, { force: true });
          })}
        >
          Download all again
        </button>
        <button role="menuitem" disabled={!failed.length} onClick={act(() => void st.removePosts(failed))}>
          Remove failed posts
        </button>
        <button role="menuitem" onClick={act(onEdit)}>
          Edit source…
        </button>
        <button
          role="menuitem"
          className="danger"
          onClick={act(() => {
            if (confirm(`Remove ${source.name} and its ${source.postIds.length} posts?`)) void st.removeSource(source.id);
          })}
        >
          Remove source
        </button>
      </div>
    </>
  );
}

function SourceEditor({ source, onClose }: { source: Source; onClose: () => void }) {
  const updateSource = useStore((s) => s.updateSource);
  const [name, setName] = useState(source.name);
  const [instructions, setInstructions] = useState(source.instructions);
  const [selector, setSelector] = useState(source.contentSelector ?? "");
  return (
    <form
      className="source-editor"
      onSubmit={(e) => {
        e.preventDefault();
        updateSource(source.id, { name: name.trim() || source.name, instructions, contentSelector: selector.trim() || undefined });
        onClose();
      }}
    >
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Address
        <input value={source.url} readOnly />
      </label>
      <label>
        Instructions for the agent
        <textarea rows={2} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
      </label>
      <label>
        Article selector <span className="muted">(CSS, when the text comes out wrong)</span>
        <input value={selector} placeholder="e.g. article .entry-content" onChange={(e) => setSelector(e.target.value)} autoCapitalize="off" />
      </label>
      <div className="row">
        <button className="btn primary" type="submit">
          Save
        </button>
        <button className="btn" type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

const STATUS_LABEL: Record<Post["status"], string> = {
  pending: "Waiting to download",
  fetching: "Downloading…",
  ready: "Ready",
  error: "Failed",
};

function PostRow({ post }: { post: Post }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: `p:${post.id}` });
  const selected = useStore((s) => s.selectedPostId === post.id);
  const selectPost = useStore((s) => s.selectPost);
  const removePosts = useStore((s) => s.removePosts);
  const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.6 : 1, zIndex: isDragging ? 5 : undefined };
  return (
    <div ref={setNodeRef} style={style} className={`post-row ${selected ? "selected" : ""} ${post.status}`}>
      <button ref={setActivatorNodeRef} className="grip" aria-label={`Drag ${post.title}`} {...attributes} {...listeners}>
        <Icon.grip />
      </button>
      <span className={`dot ${post.status}`} title={post.error ? `${STATUS_LABEL[post.status]}: ${post.error}` : STATUS_LABEL[post.status]} />
      <button className="post-title" onClick={() => selectPost(post.id)}>
        <span className="name">{post.title || post.url}</span>
        {post.date && <span className="meta">{post.date.slice(0, 10)}</span>}
      </button>
      <button className="icon-btn subtle" aria-label={`Remove ${post.title}`} title="Remove from the booklet" onClick={() => void removePosts([post.id])}>
        <Icon.close />
      </button>
    </div>
  );
}

function AddPost({ sourceId }: { sourceId: string }) {
  const addPostByUrl = useStore((s) => s.addPostByUrl);
  const setUi = useStore((s) => s.setUi);
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  if (!open) {
    return (
      <button className="add-post link small" onClick={() => setOpen(true)}>
        + Add a post by URL
      </button>
    );
  }
  return (
    <form
      className="add-post-form"
      onSubmit={(e) => {
        e.preventDefault();
        const id = addPostByUrl(sourceId, url);
        if (!id) setUi({ notice: "That post is already in the list, or the address isn't valid." });
        setUrl("");
        setOpen(false);
      }}
    >
      <input type="text" inputMode="url" autoCapitalize="off" autoCorrect="off" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} autoFocus required />
      <button className="btn small primary" type="submit">
        Add
      </button>
      <button className="btn small" type="button" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </form>
  );
}
