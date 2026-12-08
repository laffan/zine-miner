/**
 * The laid-out booklet → a PDF, either page by page in reading order or
 * imposed onto sheets for saddle stitching. Every booklet page is drawn
 * straight onto its sheet through a transform, so each font and picture is
 * embedded once however many sheets use it.
 */
import {
  PDFDocument,
  rgb,
  clip,
  concatTransformationMatrix,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
} from "pdf-lib";
import { fontkit } from "./fontkit";
import type { Booklet, LaidPage } from "./layout";
import { planPrint, type PrintPlan } from "./impose";
import type { BookletSettings } from "./settings";
import type { StoredImage } from "../platform/db";

export interface PdfOptions {
  settings: BookletSettings;
  title: string;
  images: Map<string, StoredImage>;
  onProgress?: (done: number, total: number) => void;
}

export interface PdfResult {
  bytes: Uint8Array;
  plan: PrintPlan;
}

function color(hex: string): RGB {
  let h = hex.replace("#", "");
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return rgb(0.1, 0.1, 0.1);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** A grayscale JPEG copy of a picture (for printers where colour turns muddy). */
async function grayscale(img: StoredImage): Promise<{ bytes: Uint8Array; type: "image/jpeg" }> {
  const bitmap = await createImageBitmap(new Blob([img.bytes as BlobPart], { type: img.type }));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = data.data;
    for (let i = 0; i < d.length; i += 4) {
      const y = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      d[i] = d[i + 1] = d[i + 2] = y;
    }
    ctx.putImageData(data, 0, 0);
    const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.88));
    if (!blob) throw new Error("could not convert picture to grayscale");
    return { bytes: new Uint8Array(await blob.arrayBuffer()), type: "image/jpeg" };
  } finally {
    bitmap.close();
  }
}

class Painter {
  private fonts = new Map<Uint8Array, PDFFont>();
  private pictures = new Map<string, Promise<PDFImage | null>>();

  constructor(
    private doc: PDFDocument,
    private opts: PdfOptions,
  ) {}

  private async font(bytes: Uint8Array, subset: boolean): Promise<PDFFont> {
    let f = this.fonts.get(bytes);
    if (!f) {
      f = await this.doc.embedFont(bytes, { subset });
      this.fonts.set(bytes, f);
    }
    return f;
  }

  private picture(url: string): Promise<PDFImage | null> {
    let p = this.pictures.get(url);
    if (!p) {
      p = (async () => {
        const stored = this.opts.images.get(url);
        if (!stored) return null;
        try {
          const src = this.opts.settings.grayscaleImages ? await grayscale(stored) : stored;
          return src.type === "image/png" ? await this.doc.embedPng(src.bytes) : await this.doc.embedJpg(src.bytes);
        } catch {
          return null;
        }
      })();
      this.pictures.set(url, p);
    }
    return p;
  }

  /** Draws booklet page `page` with its top-left at (x, yTop) on `sheet`, scaled by `scale`. */
  async draw(sheet: PDFPage, page: LaidPage, b: Booklet, x: number, yTop: number, scale: number): Promise<void> {
    const sheetH = sheet.getHeight();
    const H = b.height;
    sheet.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(scale, 0, 0, scale, x, sheetH - yTop - H * scale),
      rectangle(0, 0, b.width, H),
      clip(),
      endPath(),
    );
    for (const it of page.items) {
      if (it.t === "text") {
        const font = await this.font(it.face.bytes, it.face.subset);
        sheet.drawText(it.text, { x: it.x, y: H - it.y, size: it.size, font, color: color(it.color) });
      } else if (it.t === "image") {
        const img = await this.picture(it.url);
        if (img) sheet.drawImage(img, { x: it.x, y: H - it.y - it.h, width: it.w, height: it.h });
      } else {
        sheet.drawLine({
          start: { x: it.x1, y: H - it.y1 },
          end: { x: it.x2, y: H - it.y2 },
          thickness: it.width,
          color: color(it.color),
        });
      }
    }
    sheet.pushOperators(popGraphicsState());
  }
}

const MARK = rgb(0.6, 0.6, 0.6);

function tick(sheet: PDFPage, x1: number, y1: number, x2: number, y2: number, dashed = false): void {
  const H = sheet.getHeight();
  sheet.drawLine({
    start: { x: x1, y: H - y1 },
    end: { x: x2, y: H - y2 },
    thickness: 0.4,
    color: MARK,
    dashArray: dashed ? [2, 2] : undefined,
  });
}

function marks(sheet: PDFPage, plan: PrintPlan, s: BookletSettings, front: boolean): void {
  const w = plan.pageW * 2 * plan.scale;
  const h = plan.pageH * plan.scale;
  const W = plan.sheetW;
  const Hs = plan.sheetH;
  const ox = (W - plan.cols * w) / 2;
  const oy = (Hs - plan.rows * h) / 2;
  const len = 9;
  if (s.foldMarks && front) {
    // Short dashes on the spine line at the top and bottom of every spread.
    for (let r = 0; r < plan.rows; r++) {
      for (let c = 0; c < plan.cols; c++) {
        const sx = ox + c * w + w / 2;
        const top = oy + r * h;
        tick(sheet, sx, top, sx, top + len, true);
        tick(sheet, sx, top + h - len, sx, top + h, true);
      }
    }
  }
  if (plan.rows * plan.cols > 1) {
    // Cut guides where the spreads meet, at both edges of the paper.
    const reach = 20;
    for (let r = 1; r < plan.rows; r++) {
      const y = oy + r * h;
      tick(sheet, 0, y, Math.max(reach, ox - 3), y);
      tick(sheet, W - Math.max(reach, ox - 3), y, W, y);
    }
    for (let c = 1; c < plan.cols; c++) {
      const x = ox + c * w;
      tick(sheet, x, 0, x, Math.max(reach, oy - 3));
      tick(sheet, x, Hs - Math.max(reach, oy - 3), x, Hs);
    }
  }
  if (s.cropMarks) {
    const off = 3;
    const cl = Math.min(12, Math.max(0, Math.min(ox, oy) - off));
    if (cl >= 4) {
      const left = ox;
      const right = ox + plan.cols * w;
      const top = oy;
      const bottom = oy + plan.rows * h;
      for (const [cx, cy, dx, dy] of [
        [left, top, -1, -1],
        [right, top, 1, -1],
        [left, bottom, -1, 1],
        [right, bottom, 1, 1],
      ] as const) {
        tick(sheet, cx + dx * off, cy, cx + dx * (off + cl), cy);
        tick(sheet, cx, cy + dy * off, cx, cy + dy * (off + cl));
      }
    }
  }
}

export async function renderPdf(b: Booklet, opts: PdfOptions): Promise<PdfResult> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit as unknown as Parameters<PDFDocument["registerFontkit"]>[0]);
  doc.setTitle(opts.title || "Booklet");
  doc.setCreator("Zine Miner");
  doc.setProducer("Zine Miner (pdf-lib)");
  const plan = planPrint(b.pages.length, b.width, b.height, opts.settings);
  const painter = new Painter(doc, opts);
  const total = plan.sides.length;
  for (let i = 0; i < plan.sides.length; i++) {
    const side = plan.sides[i];
    const sheet = doc.addPage([plan.sheetW, plan.sheetH]);
    for (const slot of side.slots) {
      const pw = b.width * plan.scale;
      if (slot.left !== null && b.pages[slot.left]) await painter.draw(sheet, b.pages[slot.left], b, slot.x, slot.y, plan.scale);
      const rx = plan.mode === "pages" ? slot.x : slot.x + pw;
      if (slot.right !== null && b.pages[slot.right]) await painter.draw(sheet, b.pages[slot.right], b, rx, slot.y, plan.scale);
    }
    if (plan.mode === "saddle") marks(sheet, plan, opts.settings, side.side === "front");
    opts.onProgress?.(i + 1, total);
    // Let the UI breathe on long booklets.
    if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0));
  }
  const bytes = await doc.save({ useObjectStreams: true });
  return { bytes, plan };
}
