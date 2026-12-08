import type { ContentVia } from "../types";

/** A post found by a collector or the agent, before it joins the source's list. */
export interface Candidate {
  url: string;
  title: string;
  /** Title is a guess (from the URL); the page's own replaces it on extraction. */
  titleGuessed?: boolean;
  date?: string;
  author?: string;
  excerpt?: string;
  /** Full body when the collector got it for free (Substack, WordPress, full-text feeds). */
  html?: string;
  via?: ContentVia;
  paywalled?: boolean;
}

export type Progress = (message: string) => void;
