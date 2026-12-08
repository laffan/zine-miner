/**
 * Everything the reader can change about how the booklet looks and prints.
 * All lengths are PDF points (72 to the inch).
 */

export const PT_PER_IN = 72;
export const PT_PER_MM = 72 / 25.4;

export type PageSizeId = "a5" | "a6" | "halfLetter" | "quarterLetter" | "pocket" | "custom";
export type SheetSizeId = "letter" | "a4" | "legal" | "tabloid" | "a3";

export const PAGE_SIZES: Record<Exclude<PageSizeId, "custom">, { label: string; w: number; h: number }> = {
  halfLetter: { label: "Half Letter · 5.5 × 8.5 in", w: 5.5 * PT_PER_IN, h: 8.5 * PT_PER_IN },
  quarterLetter: { label: "Quarter Letter · 4.25 × 5.5 in", w: 4.25 * PT_PER_IN, h: 5.5 * PT_PER_IN },
  a5: { label: "A5 · 148 × 210 mm", w: 148 * PT_PER_MM, h: 210 * PT_PER_MM },
  a6: { label: "A6 · 105 × 148 mm", w: 105 * PT_PER_MM, h: 148 * PT_PER_MM },
  pocket: { label: "Pocket · 4.25 × 7 in", w: 4.25 * PT_PER_IN, h: 7 * PT_PER_IN },
};

export const SHEET_SIZES: Record<SheetSizeId, { label: string; w: number; h: number }> = {
  letter: { label: "US Letter", w: 612, h: 792 },
  a4: { label: "A4", w: 595.28, h: 841.89 },
  legal: { label: "US Legal", w: 612, h: 1008 },
  tabloid: { label: "Tabloid", w: 792, h: 1224 },
  a3: { label: "A3", w: 841.89, h: 1190.55 },
};

export interface Margins {
  top: number;
  bottom: number;
  /** Binding side. */
  inner: number;
  outer: number;
}

export type PostStart = "continue" | "newPage" | "recto";
export type PageNumbers = "none" | "outer" | "center";
export type ImageMode = "full" | "half" | "none";

export interface BookletSettings {
  title: string;
  subtitle: string;

  pageSize: PageSizeId;
  customWidth: number;
  customHeight: number;
  margins: Margins;

  bodyFont: string;
  headingFont: string;
  monoFont: string;
  fontSize: number;
  /** Multiple of the font size. */
  lineHeight: number;
  /** Space after a paragraph, in lines (0 for book-style indented paragraphs). */
  paragraphSpacing: number;
  /** First-line indent in ems; applied to paragraphs that follow a paragraph. */
  indent: number;
  textAlign: "left" | "justify";
  /** Break long words at line ends (English patterns). */
  hyphenate: boolean;
  /** Post title size as a multiple of the body size. */
  titleScale: number;
  /** Section heading size (h2) as a multiple of the body size; smaller levels step down. */
  headingScale: number;
  inkColor: string;

  images: ImageMode;
  /** Largest share of the text block's height a picture may take, 0–1. */
  imageMaxHeight: number;
  grayscaleImages: boolean;
  captions: boolean;

  cover: boolean;
  contents: boolean;
  bylines: boolean;
  sourceDividers: boolean;
  postStart: PostStart;
  pageNumbers: PageNumbers;
  runningHeads: boolean;

  /** "none" prints pages in reading order; "saddle" imposes them for folding. */
  imposition: "none" | "saddle";
  sheetSize: SheetSizeId;
  /** 0 = one signature holding every page. */
  pagesPerSignature: number;
  /** Put more than one spread on a sheet side when they fit (e.g. quarter letter on letter). */
  fillSheet: boolean;
  foldMarks: boolean;
  cropMarks: boolean;
}

export const DEFAULT_BOOKLET: BookletSettings = {
  title: "",
  subtitle: "",
  pageSize: "halfLetter",
  customWidth: 5 * PT_PER_IN,
  customHeight: 8 * PT_PER_IN,
  margins: { top: 50, bottom: 54, inner: 48, outer: 40 },
  bodyFont: "spectral",
  headingFont: "spectral",
  monoFont: "plexmono",
  fontSize: 10.5,
  lineHeight: 1.42,
  paragraphSpacing: 0.55,
  indent: 0,
  textAlign: "justify",
  hyphenate: true,
  titleScale: 2,
  headingScale: 1.3,
  inkColor: "#1a1a1a",
  images: "full",
  imageMaxHeight: 0.6,
  grayscaleImages: false,
  captions: true,
  cover: true,
  contents: true,
  bylines: true,
  sourceDividers: false,
  postStart: "newPage",
  pageNumbers: "outer",
  runningHeads: false,
  imposition: "saddle",
  sheetSize: "letter",
  pagesPerSignature: 0,
  fillSheet: true,
  foldMarks: true,
  cropMarks: false,
};

export function pageDimensions(s: BookletSettings): { w: number; h: number } {
  if (s.pageSize === "custom") {
    return { w: clamp(s.customWidth, 72, 1200), h: clamp(s.customHeight, 72, 1600) };
  }
  const p = PAGE_SIZES[s.pageSize] ?? PAGE_SIZES.halfLetter;
  return { w: p.w, h: p.h };
}

/** Fills in settings added after a project was saved. */
export function withDefaults(s: Partial<BookletSettings> | undefined): BookletSettings {
  return {
    ...DEFAULT_BOOKLET,
    ...(s ?? {}),
    margins: { ...DEFAULT_BOOKLET.margins, ...(s?.margins ?? {}) },
  };
}

export function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}
