/**
 * Gathers what an export needs from storage — the ready posts in order, their
 * Markdown, the pictures that downloaded — and, for the booklet, the
 * typefaces and the page layout.
 */
import type { Project } from "../types";
import { getContents, getImage, type StoredImage } from "../platform/db";
import { markdownImageUrls } from "../extract/images";
import { prepareFontBook } from "./fonts";
import { layoutBooklet, type Booklet, type BookletSection } from "./layout";
import { withDefaults, type BookletSettings } from "./settings";

export interface PreparedBooklet {
  booklet: Booklet;
  settings: BookletSettings;
  title: string;
  images: Map<string, StoredImage>;
  postCount: number;
}

export interface ProjectContent {
  settings: BookletSettings;
  title: string;
  sections: BookletSection[];
  /** Downloaded pictures the posts use (none when pictures are left out). */
  images: Map<string, StoredImage>;
  postCount: number;
}

/** The ready posts in list order, with their Markdown and pictures — what every export is made from. */
export async function gatherContent(project: Project): Promise<ProjectContent> {
  const settings = withDefaults(project.booklet);
  const ids: string[] = [];
  for (const s of project.sources) {
    for (const id of s.postIds) if (project.posts[id]?.status === "ready") ids.push(id);
  }
  const contents = await getContents(ids);

  const sections: BookletSection[] = project.sources.map((s) => ({
    id: s.id,
    name: s.name,
    url: s.url,
    entries: s.postIds
      .map((id) => project.posts[id])
      .filter((p) => p?.status === "ready" && contents.get(p.id)?.markdown)
      .map((p) => ({
        id: p.id,
        title: p.title,
        author: p.author,
        date: p.date,
        url: p.url,
        markdown: contents.get(p.id)!.markdown,
      })),
  }));

  const images = new Map<string, StoredImage>();
  if (settings.images !== "none") {
    const urls = new Set<string>();
    for (const sec of sections) for (const e of sec.entries) for (const u of markdownImageUrls(e.markdown)) urls.add(u);
    await Promise.all(
      [...urls].map(async (u) => {
        const img = await getImage(u);
        if (img) images.set(u, img);
      }),
    );
  }
  const title = settings.title.trim() || project.name;
  return { settings, title, sections, images, postCount: sections.reduce((a, s) => a + s.entries.length, 0) };
}

export async function prepareBooklet(project: Project): Promise<PreparedBooklet> {
  const { settings, title, sections, images, postCount } = await gatherContent(project);
  const fonts = await prepareFontBook([settings.bodyFont, settings.headingFont, settings.monoFont]);
  const booklet = layoutBooklet({
    settings,
    fallbackTitle: project.name,
    sections,
    images: new Map([...images].map(([u, i]) => [u, { width: i.width, height: i.height }])),
    fonts,
  });
  return { booklet, settings, title, images, postCount };
}

export function exportFileName(title: string, ext: "pdf" | "epub"): string {
  const base = title
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .toLowerCase()
    .slice(0, 60);
  return `${base || "booklet"}.${ext}`;
}
