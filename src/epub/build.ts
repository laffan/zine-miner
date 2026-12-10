/**
 * From a project to an EPUB file: the same ready posts and pictures the
 * booklet uses (grayscale if the booklet's are), and — when asked — the
 * booklet's body, heading and code typefaces.
 */
import type { Project } from "../types";
import { gatherContent, exportFileName } from "../booklet/build";
import { loadFace } from "../booklet/fonts";
import { bundledFont, type StyleKey } from "../booklet/fontList";
import { grayscale } from "../booklet/grayscale";
import { buildEpub, type EpubFont, type EpubImage, type EpubInput } from "./epub";

export interface EpubExport {
  bytes: Uint8Array;
  fileName: string;
  chapters: number;
  pictures: number;
}

async function faces(family: string, css: string, styles: StyleKey[]): Promise<EpubFont[]> {
  const out: EpubFont[] = [];
  for (const style of styles) out.push({ family: css, style, bytes: (await loadFace(family, style)).bytes });
  return out;
}

export async function exportEpub(project: Project, opts: { embedFonts: boolean; onStep?: (step: string) => void }): Promise<EpubExport> {
  const { settings, title, sections, images: stored, postCount } = await gatherContent(project);
  if (!postCount) throw new Error("No posts ready");

  const images = new Map<string, EpubImage>();
  if (settings.grayscaleImages && stored.size) opts.onStep?.("Pictures…");
  for (const [url, img] of stored) images.set(url, settings.grayscaleImages ? await grayscale(img) : img);

  const families: EpubInput["families"] = {
    bodyGeneric: bundledFont(settings.bodyFont)?.category === "sans" ? "sans-serif" : "serif",
  };
  const fonts: EpubFont[] = [];
  if (opts.embedFonts) {
    opts.onStep?.("Fonts…");
    families.body = "ZM Body";
    fonts.push(...(await faces(settings.bodyFont, "ZM Body", ["regular", "italic", "bold", "boldItalic"])));
    if (settings.headingFont !== settings.bodyFont) {
      families.heading = "ZM Heading";
      fonts.push(...(await faces(settings.headingFont, "ZM Heading", ["bold"])));
    }
    const hasCode = sections.some((s) => s.entries.some((e) => /`|^(?: {4}|\t)\S/m.test(e.markdown)));
    if (hasCode) {
      families.mono = "ZM Mono";
      fonts.push(...(await faces(settings.monoFont, "ZM Mono", ["regular"])));
    }
  }

  opts.onStep?.("Writing the EPUB…");
  const out = buildEpub({
    uuid: project.id,
    title,
    subtitle: settings.subtitle,
    settings,
    sections,
    images,
    fonts,
    families,
  });
  return { ...out, fileName: exportFileName(title, "epub") };
}
