import type { BookletSettings } from "./booklet/settings";

/** What kind of site a source turned out to be. Decides which collectors apply. */
export type Platform =
  | "substack"
  | "wordpress"
  | "ghost"
  | "blogger"
  | "medium"
  | "tumblr"
  | "rss"
  | "generic";

export type PostStatus = "pending" | "fetching" | "ready" | "error";

/** How a post's text was obtained — shown in the UI so a thin post can be explained. */
export type ContentVia = "api" | "feed" | "page" | "claude" | "manual";

/** One post in a source's list. Its HTML and Markdown live in the content store. */
export interface Post {
  id: string;
  sourceId: string;
  url: string;
  title: string;
  /** The title is a stand-in (from the URL); extraction replaces it with the page's own. */
  titleGuessed?: boolean;
  author?: string;
  /** ISO date, when known. */
  date?: string;
  excerpt?: string;
  status: PostStatus;
  error?: string;
  via?: ContentVia;
  /** True once the Markdown has been edited by hand; re-extraction asks first. */
  edited?: boolean;
  /** The site marks the post as paid-only; the text may stop at the paywall. */
  paywalled?: boolean;
  wordCount?: number;
  imageCount?: number;
}

/** A post's article body, stored separately from the project so saves stay small. */
export interface PostContent {
  id: string;
  projectId: string;
  /** Cleaned article HTML (sanitized), or the raw body a bulk API returned. */
  html: string;
  /** Body Markdown — the title and byline are kept on the Post, not in here. */
  markdown: string;
  /** Set when `html` came from a bulk API and hasn't been converted yet. */
  prefetched?: boolean;
}

export type SourceStatus = "idle" | "discovering" | "extracting" | "error";

export interface Source {
  id: string;
  url: string;
  name: string;
  platform: Platform;
  /** Free-text guidance for the agent: "only 2023", "skip podcasts", … */
  instructions: string;
  /** CSS selector for the article body when automatic extraction picks wrong. */
  contentSelector?: string;
  /** Booklet order of this source's posts. */
  postIds: string[];
  /** URLs the user removed, so a later discovery run doesn't bring them back. */
  removedUrls: string[];
  status: SourceStatus;
  error?: string;
  agentSummary?: string;
  lastDiscoveredAt?: number;
  collapsed?: boolean;
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** Booklet order of sources. */
  sources: Source[];
  posts: Record<string, Post>;
  booklet: BookletSettings;
}

/** A line in the activity log (agent turns, fetches, errors). */
export interface LogEntry {
  id: number;
  at: number;
  level: "info" | "warn" | "error" | "agent";
  scope: string;
  message: string;
}
