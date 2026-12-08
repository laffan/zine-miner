/**
 * App state: the open project, what's selected, and the jobs running against
 * it (discovery and extraction). Projects persist to IndexedDB on a short
 * debounce; post bodies are written separately (db.putContent) when they
 * change, so reordering a list never rewrites megabytes of text.
 */
import { create } from "zustand";
import type { Platform, Post, PostContent, Project, Source } from "./types";
import { DEFAULT_BOOKLET, withDefaults, type BookletSettings } from "./booklet/settings";
import * as db from "./platform/db";
import { loadSettings, saveSettings, type AppSettings } from "./platform/appSettings";
import { newId } from "./platform/env";
import { log, errorMessage } from "./log";
import type { Candidate } from "./discover/candidate";
import { runDiscovery, type DiscoverySink } from "./discover/agent";
import { collectDirect } from "./discover/direct";
import { normalizeUrl, titleFromUrl, withScheme } from "./discover/urls";
import { extractPost } from "./extract/extract";

export type MainView = "post" | "booklet";
export type PostView = "split" | "html" | "markdown";

interface Job {
  kind: "discover" | "extract";
  controller: AbortController;
  progress: string;
}

interface State {
  projects: Project[];
  project: Project | null;
  selectedSourceId: string | null;
  selectedPostId: string | null;
  mainView: MainView;
  postView: PostView;
  drawerOpen: boolean;
  settingsOpen: boolean;
  logOpen: boolean;
  settings: AppSettings;
  jobs: Record<string, Job>;
  /** Bumped whenever a post's stored content changes, so views reload it. */
  contentVersion: Record<string, number>;
  notice: string | null;

  init(): Promise<void>;
  createProject(name?: string): Promise<void>;
  openProject(id: string): void;
  renameProject(name: string): void;
  deleteProject(id: string): Promise<void>;
  setUi(patch: Partial<Pick<State, "mainView" | "postView" | "drawerOpen" | "settingsOpen" | "logOpen" | "notice">>): void;
  saveAppSettings(s: AppSettings): void;
  updateBooklet(patch: Partial<BookletSettings>): void;

  addSource(url: string, instructions: string): string | null;
  updateSource(id: string, patch: Partial<Source>): void;
  removeSource(id: string): Promise<void>;
  moveSource(id: string, toIndex: number): void;
  movePost(postId: string, toSourceId: string, toIndex: number): void;
  removePosts(postIds: string[]): Promise<void>;
  addPostByUrl(sourceId: string, url: string): string | null;
  selectPost(postId: string | null): void;
  selectSource(sourceId: string | null): void;
  updatePost(postId: string, patch: Partial<Post>): void;
  saveMarkdown(postId: string, markdown: string): Promise<void>;

  discover(sourceId: string): Promise<void>;
  extract(sourceId: string, opts?: { postIds?: string[]; force?: boolean }): Promise<void>;
  cancel(sourceId: string): void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function persist(project: Project) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    db.putProject(project).catch((e) => log.error("storage", `could not save project: ${errorMessage(e)}`));
  }, 400);
}

function emptyProject(name: string): Project {
  const now = Date.now();
  return {
    id: newId(),
    name,
    createdAt: now,
    updatedAt: now,
    sources: [],
    posts: {},
    booklet: { ...DEFAULT_BOOKLET, margins: { ...DEFAULT_BOOKLET.margins }, title: name },
  };
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export const useStore = create<State>((set, get) => {
  /** Applies a change to the open project, stamps and persists it. */
  const mutate = (fn: (p: Project) => Project) => {
    const p = get().project;
    if (!p) return;
    const next = { ...fn(p), updatedAt: Date.now() };
    set({ project: next, projects: get().projects.map((x) => (x.id === next.id ? next : x)) });
    persist(next);
  };

  const patchSource = (id: string, patch: Partial<Source>) =>
    mutate((p) => ({ ...p, sources: p.sources.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));

  const patchPost = (id: string, patch: Partial<Post>) =>
    mutate((p) => (p.posts[id] ? { ...p, posts: { ...p.posts, [id]: { ...p.posts[id], ...patch } } } : p));

  const bumpContent = (id: string) => set({ contentVersion: { ...get().contentVersion, [id]: (get().contentVersion[id] ?? 0) + 1 } });

  const setJob = (sourceId: string, job: Job | null) => {
    const jobs = { ...get().jobs };
    if (job) jobs[sourceId] = job;
    else delete jobs[sourceId];
    set({ jobs });
  };

  const setProgress = (sourceId: string, progress: string) => {
    const job = get().jobs[sourceId];
    if (job) set({ jobs: { ...get().jobs, [sourceId]: { ...job, progress } } });
  };

  const source = (id: string) => get().project?.sources.find((s) => s.id === id);

  /** Adds collector/agent candidates to a source, skipping duplicates and user removals. */
  const addCandidates = (sourceId: string, cands: Candidate[]) => {
    const p = get().project;
    const s = source(sourceId);
    if (!p || !s) return { added: 0, duplicates: 0, skippedRemoved: 0 };
    const known = new Set(s.postIds.map((id) => normalizeUrl(p.posts[id]?.url ?? "") ?? ""));
    const removed = new Set(s.removedUrls);
    const posts = { ...p.posts };
    const ids: string[] = [];
    const contents: PostContent[] = [];
    let duplicates = 0;
    let skippedRemoved = 0;
    for (const c of cands) {
      const key = normalizeUrl(c.url);
      if (!key) continue;
      if (known.has(key)) {
        duplicates++;
        continue;
      }
      if (removed.has(key)) {
        skippedRemoved++;
        continue;
      }
      known.add(key);
      const id = newId();
      posts[id] = {
        id,
        sourceId,
        url: c.url,
        title: c.title,
        titleGuessed: c.titleGuessed,
        date: c.date,
        author: c.author,
        excerpt: c.excerpt,
        paywalled: c.paywalled,
        via: c.via,
        status: "pending",
      };
      if (c.html) contents.push({ id, projectId: p.id, html: c.html, markdown: "", prefetched: true });
      ids.push(id);
    }
    if (contents.length) Promise.all(contents.map((c) => db.putContent(c))).catch((e) => log.error("storage", errorMessage(e)));
    mutate((proj) => ({
      ...proj,
      posts,
      sources: proj.sources.map((x) => (x.id === sourceId ? { ...x, postIds: [...x.postIds, ...ids] } : x)),
    }));
    return { added: ids.length, duplicates, skippedRemoved };
  };

  return {
    projects: [],
    project: null,
    selectedSourceId: null,
    selectedPostId: null,
    mainView: "post",
    postView: "split",
    drawerOpen: false,
    settingsOpen: false,
    logOpen: false,
    settings: loadSettings(),
    jobs: {},
    contentVersion: {},
    notice: null,

    async init() {
      const projects = (await db.listProjects()).map((p) => ({ ...p, booklet: withDefaults(p.booklet) }));
      // A post caught mid-extraction when the app closed is just pending again.
      for (const p of projects) {
        for (const post of Object.values(p.posts)) if (post.status === "fetching") post.status = "pending";
        for (const s of p.sources) if (s.status === "discovering" || s.status === "extracting") s.status = "idle";
      }
      set({ projects });
      const lastId = localStorage.getItem("zine-miner.lastProject");
      const open = projects.find((p) => p.id === lastId) ?? projects[0];
      if (open) get().openProject(open.id);
      else await get().createProject("My first zine");
    },

    async createProject(name = "Untitled zine") {
      const p = emptyProject(name);
      await db.putProject(p);
      set({ projects: [p, ...get().projects] });
      get().openProject(p.id);
    },

    openProject(id) {
      const p = get().projects.find((x) => x.id === id);
      if (!p) return;
      Object.values(get().jobs).forEach((j) => j.controller.abort());
      localStorage.setItem("zine-miner.lastProject", id);
      set({ project: p, selectedSourceId: p.sources[0]?.id ?? null, selectedPostId: null, mainView: "post", jobs: {}, drawerOpen: false });
    },

    renameProject(name) {
      mutate((p) => ({ ...p, name }));
    },

    async deleteProject(id) {
      await db.deleteProject(id);
      const projects = get().projects.filter((p) => p.id !== id);
      set({ projects });
      if (get().project?.id === id) {
        if (projects[0]) get().openProject(projects[0].id);
        else await get().createProject("Untitled zine");
      }
    },

    setUi(patch) {
      set(patch);
    },

    saveAppSettings(s) {
      saveSettings(s);
      set({ settings: s });
    },

    updateBooklet(patch) {
      mutate((p) => ({ ...p, booklet: { ...p.booklet, ...patch } }));
    },

    addSource(url, instructions) {
      const normalized = normalizeUrl(withScheme(url));
      if (!normalized) return null;
      const s: Source = {
        id: newId(),
        url: normalized,
        name: hostLabel(normalized),
        platform: "generic" as Platform,
        instructions,
        postIds: [],
        removedUrls: [],
        status: "idle",
      };
      mutate((p) => ({ ...p, sources: [...p.sources, s] }));
      set({ selectedSourceId: s.id });
      return s.id;
    },

    updateSource(id, patch) {
      patchSource(id, patch);
    },

    async removeSource(id) {
      get().cancel(id);
      const s = source(id);
      if (!s) return;
      await db.deleteContent(s.postIds);
      mutate((p) => {
        const posts = { ...p.posts };
        s.postIds.forEach((pid) => delete posts[pid]);
        return { ...p, posts, sources: p.sources.filter((x) => x.id !== id) };
      });
      if (get().selectedSourceId === id) set({ selectedSourceId: null, selectedPostId: null });
    },

    moveSource(id, toIndex) {
      mutate((p) => {
        const list = [...p.sources];
        const from = list.findIndex((s) => s.id === id);
        if (from < 0) return p;
        const [s] = list.splice(from, 1);
        list.splice(Math.max(0, Math.min(toIndex, list.length)), 0, s);
        return { ...p, sources: list };
      });
    },

    movePost(postId, toSourceId, toIndex) {
      mutate((p) => {
        const post = p.posts[postId];
        if (!post) return p;
        const sources = p.sources.map((s) => ({ ...s, postIds: s.postIds.filter((id) => id !== postId) }));
        const target = sources.find((s) => s.id === toSourceId);
        if (!target) return p;
        target.postIds.splice(Math.max(0, Math.min(toIndex, target.postIds.length)), 0, postId);
        return { ...p, sources, posts: { ...p.posts, [postId]: { ...post, sourceId: toSourceId } } };
      });
    },

    async removePosts(postIds) {
      const p = get().project;
      if (!p) return;
      const gone = new Set(postIds);
      await db.deleteContent(postIds);
      mutate((proj) => {
        const posts = { ...proj.posts };
        const sources = proj.sources.map((s) => {
          const removedUrls = [...s.removedUrls];
          for (const id of s.postIds) {
            if (!gone.has(id)) continue;
            const key = normalizeUrl(proj.posts[id]?.url ?? "");
            if (key && !removedUrls.includes(key)) removedUrls.push(key);
          }
          return { ...s, postIds: s.postIds.filter((id) => !gone.has(id)), removedUrls };
        });
        postIds.forEach((id) => delete posts[id]);
        return { ...proj, posts, sources };
      });
      if (get().selectedPostId && gone.has(get().selectedPostId!)) set({ selectedPostId: null });
    },

    addPostByUrl(sourceId, url) {
      const normalized = normalizeUrl(withScheme(url));
      if (!normalized) return null;
      // Adding by hand overrides an earlier removal.
      const s = source(sourceId);
      if (s?.removedUrls.includes(normalized)) {
        patchSource(sourceId, { removedUrls: s.removedUrls.filter((u) => u !== normalized) });
      }
      const r = addCandidates(sourceId, [{ url: normalized, title: titleFromUrl(normalized), titleGuessed: true, via: "manual" }]);
      if (!r.added) return null;
      const added = source(sourceId)!.postIds.at(-1)!;
      void get().extract(sourceId, { postIds: [added] });
      return added;
    },

    selectPost(postId) {
      const post = postId ? get().project?.posts[postId] : null;
      set({ selectedPostId: postId, selectedSourceId: post?.sourceId ?? get().selectedSourceId, mainView: "post" });
    },

    selectSource(sourceId) {
      set({ selectedSourceId: sourceId });
    },

    updatePost(postId, patch) {
      patchPost(postId, patch);
    },

    async saveMarkdown(postId, markdown) {
      const p = get().project;
      if (!p) return;
      const existing = await db.getContent(postId);
      await db.putContent({ id: postId, projectId: p.id, html: existing?.html ?? "", markdown, prefetched: false });
      patchPost(postId, { edited: true, status: "ready" });
      bumpContent(postId);
    },

    async discover(sourceId) {
      const s = source(sourceId);
      if (!s || get().jobs[sourceId]) return;
      const controller = new AbortController();
      setJob(sourceId, { kind: "discover", controller, progress: get().settings.apiKey.trim() ? "Starting the agent…" : "Looking at the site…" });
      patchSource(sourceId, { status: "discovering", error: undefined });
      const projectId = get().project!.id;

      const listPosts = () => {
        const p = get().project;
        const src = source(sourceId);
        if (!p || !src) return [];
        return src.postIds.map((id) => p.posts[id]).filter(Boolean).map((x) => ({ url: x.url, title: x.title, date: x.date }));
      };

      const sink: DiscoverySink = {
        listPosts,
        addPosts: (cands) => addCandidates(sourceId, cands),
        removePosts: (match) => {
          const p = get().project;
          const src = source(sourceId);
          if (!p || !src) return 0;
          const ids = src.postIds.filter((id) => p.posts[id] && match(p.posts[id]));
          // The agent trimming its own list isn't the user removing posts, so
          // these aren't remembered as removals.
          void db.deleteContent(ids);
          mutate((proj) => {
            const posts = { ...proj.posts };
            ids.forEach((id) => delete posts[id]);
            return { ...proj, posts, sources: proj.sources.map((x) => (x.id === sourceId ? { ...x, postIds: x.postIds.filter((id) => !ids.includes(id)) } : x)) };
          });
          return ids.length;
        },
        setPlatform: (platform) => patchSource(sourceId, { platform }),
        setName: (name) => {
          const src = source(sourceId);
          // "Blog Name | Author | Substack" → "Blog Name"
          const clean = name.split(/\s+[|·–—]\s+/)[0].trim() || name;
          if (src && src.name === hostLabel(src.url)) patchSource(sourceId, { name: clean.slice(0, 80) });
        },
        setContentSelector: (sel) => patchSource(sourceId, { contentSelector: sel }),
        testExtract: async (url, selector) => {
          const src = source(sourceId)!;
          const p = get().project!;
          const existingId = src.postIds.find((id) => normalizeUrl(p.posts[id]?.url ?? "") === normalizeUrl(url));
          const existing = existingId ? await db.getContent(existingId) : undefined;
          const probe: Post = existingId
            ? { ...p.posts[existingId] }
            : { id: "test", sourceId, url, title: titleFromUrl(url), titleGuessed: true, status: "pending" };
          const useExisting = selector ? undefined : existing;
          const out = await extractPost(probe, { ...src, contentSelector: selector ?? src.contentSelector }, useExisting, get().settings, controller.signal);
          return [
            `Title: ${out.post.title}`,
            `Author: ${out.post.author ?? "?"}; date: ${out.post.date?.slice(0, 10) ?? "?"}; via: ${out.post.via}`,
            `Words: ${out.post.wordCount}; pictures: ${out.post.imageCount}${out.post.paywalled ? "; PAYWALLED (text may stop early)" : ""}`,
            `Markdown starts:\n${out.content.markdown.slice(0, 900)}`,
            `Markdown ends:\n${out.content.markdown.slice(-400)}`,
          ].join("\n");
        },
        progress: (m) => setProgress(sourceId, m),
      };

      try {
        const useAgent = !!get().settings.apiKey.trim();
        const res = useAgent
          ? await runDiscovery(
              get().settings,
              { url: s.url, instructions: s.instructions, existingCount: s.postIds.length },
              sink,
              controller.signal,
            )
          : await collectDirect(s.url, sink, controller.signal);
        if (get().project?.id !== projectId) return;
        if (useAgent) log.info("agent", `done in ${res.turns} turns — ${res.inputTokens.toLocaleString()} input / ${res.outputTokens.toLocaleString()} output tokens`);
        patchSource(sourceId, { status: "idle", agentSummary: res.summary, lastDiscoveredAt: Date.now() });
        setJob(sourceId, null);
        // Straight on to extraction: that's the point of having found them.
        void get().extract(sourceId);
      } catch (e) {
        const msg = errorMessage(e);
        log.error("agent", msg);
        if (get().project?.id === projectId) patchSource(sourceId, { status: msg === "cancelled" ? "idle" : "error", error: msg === "cancelled" ? undefined : msg });
        setJob(sourceId, null);
      }
    },

    async extract(sourceId, opts = {}) {
      const s = source(sourceId);
      if (!s) return;
      const running = get().jobs[sourceId];
      if (running && running.kind === "discover") return;
      if (running && opts.postIds) {
        // Already extracting this source: queue the extra posts by marking them pending.
        opts.postIds.forEach((id) => patchPost(id, { status: "pending", error: undefined }));
        return;
      }
      if (running) return;
      const p = get().project!;
      const ids = (opts.postIds ?? s.postIds).filter((id) => {
        const post = p.posts[id];
        return post && (opts.force || opts.postIds || post.status === "pending" || post.status === "error");
      });
      if (!ids.length) return;
      const controller = new AbortController();
      setJob(sourceId, { kind: "extract", controller, progress: `Extracting 0/${ids.length}…` });
      patchSource(sourceId, { status: "extracting", error: undefined });
      ids.forEach((id) => patchPost(id, { status: "pending", error: undefined }));
      let done = 0;
      let failed = 0;
      const queue = [...ids];

      const worker = async () => {
        for (;;) {
          if (controller.signal.aborted) return;
          // Posts added while this job runs are picked up too.
          let id = queue.shift();
          if (!id) {
            const extra = source(sourceId)?.postIds.find((x) => get().project?.posts[x]?.status === "pending" && !ids.includes(x));
            if (!extra) return;
            ids.push(extra);
            id = extra;
          }
          const post = get().project?.posts[id];
          const src = source(sourceId);
          if (!post || !src) continue;
          patchPost(id, { status: "fetching" });
          try {
            const existing = await db.getContent(id);
            const out = await extractPost(post, src, existing, get().settings, controller.signal);
            const proj = get().project;
            if (!proj?.posts[id]) continue; // removed meanwhile
            await db.putContent({ id, projectId: proj.id, ...out.content, prefetched: false });
            patchPost(id, { ...out.post, edited: false });
            bumpContent(id);
          } catch (e) {
            if (controller.signal.aborted) {
              patchPost(id, { status: "pending" });
              return;
            }
            failed++;
            const msg = errorMessage(e);
            log.warn("extract", `${post.url}: ${msg}`);
            patchPost(id, { status: "error", error: msg });
          }
          done++;
          setProgress(sourceId, `Extracting ${done}/${ids.length}…`);
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      setJob(sourceId, null);
      if (source(sourceId)) {
        patchSource(sourceId, { status: "idle" });
        log.info("extract", `${source(sourceId)!.name}: ${done - failed} extracted, ${failed} failed`);
      }
    },

    cancel(sourceId) {
      const job = get().jobs[sourceId];
      if (job) job.controller.abort();
    },
  };
});

/** Booklet order: sources in order, each source's posts in order, ready ones only. */
export function orderedPosts(project: Project, onlyReady = true): Post[] {
  const out: Post[] = [];
  for (const s of project.sources) {
    for (const id of s.postIds) {
      const p = project.posts[id];
      if (p && (!onlyReady || p.status === "ready")) out.push(p);
    }
  }
  return out;
}
