/**
 * Saddle-stitch imposition: which booklet page goes where on which side of
 * which printed sheet. Pure arithmetic, no drawing — the PDF writer and the
 * export dialog's instructions both read the plan.
 *
 * A signature of `s` pages starting at page `b` (0-based) is made of s/4
 * folded sheets nested inside each other. Sheet k (outermost first) carries
 *   front: [b+s-1-2k | b+2k]      back: [b+2k+1 | b+s-2-2k]
 * read as left | right with the sheet turned over around its vertical axis.
 */
import { SHEET_SIZES, type BookletSettings } from "./settings";

export interface Spread {
  left: number | null;
  right: number | null;
}

export interface ImposedSheet {
  front: Spread;
  back: Spread;
}

export function signatureSizes(pageCount: number, pagesPerSignature: number): number[] {
  const total = Math.ceil(pageCount / 4) * 4;
  if (total === 0) return [];
  const per = pagesPerSignature > 0 ? Math.max(4, Math.ceil(pagesPerSignature / 4) * 4) : total;
  const sizes: number[] = [];
  for (let done = 0; done < total; done += per) sizes.push(Math.min(per, total - done));
  return sizes;
}

/** Folded sheets in stacking order (signature by signature, outermost sheet first). */
export function imposeSaddle(pageCount: number, pagesPerSignature = 0): ImposedSheet[] {
  const out: ImposedSheet[] = [];
  const page = (i: number) => (i < pageCount ? i : null);
  let b = 0;
  for (const s of signatureSizes(pageCount, pagesPerSignature)) {
    for (let k = 0; k < s / 4; k++) {
      out.push({
        front: { left: page(b + s - 1 - 2 * k), right: page(b + 2 * k) },
        back: { left: page(b + 2 * k + 1), right: page(b + s - 2 - 2 * k) },
      });
    }
    b += s;
  }
  return out;
}

export interface Slot {
  /** Top-left of the spread (or page) on the sheet, in points from the sheet's top-left. */
  x: number;
  y: number;
  left: number | null;
  right: number | null;
}

export interface SheetSide {
  /** 1-based physical sheet number and which side this is. */
  sheet: number;
  side: "front" | "back" | "single";
  slots: Slot[];
}

export interface PrintPlan {
  mode: "pages" | "saddle";
  sheetW: number;
  sheetH: number;
  /** Scale applied to the booklet pages (1 unless they had to shrink to fit). */
  scale: number;
  pageW: number;
  pageH: number;
  rows: number;
  cols: number;
  sides: SheetSide[];
  /** Folded sheets the booklet needs, and physical sheets of paper that holds. */
  foldedSheets: number;
  paperSheets: number;
  signatures: number[];
  instructions: string[];
}

interface Fit {
  landscape: boolean;
  sheetW: number;
  sheetH: number;
  rows: number;
  cols: number;
  scale: number;
}

function bestFit(unitW: number, unitH: number, paperW: number, paperH: number, fill: boolean): Fit {
  const options = [
    { landscape: false, sheetW: paperW, sheetH: paperH },
    { landscape: true, sheetW: paperH, sheetH: paperW },
  ].map((o) => {
    const cols = Math.floor((o.sheetW + 0.5) / unitW);
    const rows = Math.floor((o.sheetH + 0.5) / unitH);
    const n = cols * rows;
    const scale = n ? 1 : Math.min(o.sheetW / unitW, o.sheetH / unitH);
    return { ...o, cols: Math.max(1, fill ? cols : Math.min(cols, 1)), rows: Math.max(1, fill ? rows : Math.min(rows, 1)), n, scale };
  });
  const fitting = options.filter((o) => o.n > 0);
  if (fitting.length) {
    // Most copies per side; on a tie, the orientation that wastes less paper.
    fitting.sort((a, b) => {
      const na = fill ? a.n : 1;
      const nb = fill ? b.n : 1;
      if (na !== nb) return nb - na;
      const waste = (o: typeof a) => o.sheetW * o.sheetH - (fill ? o.n : 1) * unitW * unitH;
      const wa = waste(a);
      const wb = waste(b);
      if (Math.abs(wa - wb) > 1) return wa - wb;
      return (unitW >= unitH ? 1 : -1) * (Number(b.landscape) - Number(a.landscape));
    });
    const f = fitting[0];
    return { landscape: f.landscape, sheetW: f.sheetW, sheetH: f.sheetH, rows: fill ? f.rows : 1, cols: fill ? f.cols : 1, scale: 1 };
  }
  options.sort((a, b) => b.scale - a.scale);
  const f = options[0];
  return { landscape: f.landscape, sheetW: f.sheetW, sheetH: f.sheetH, rows: 1, cols: 1, scale: f.scale };
}

function grid(fit: Fit, unitW: number, unitH: number): { x: number; y: number }[] {
  const w = unitW * fit.scale;
  const h = unitH * fit.scale;
  const ox = (fit.sheetW - fit.cols * w) / 2;
  const oy = (fit.sheetH - fit.rows * h) / 2;
  const cells: { x: number; y: number }[] = [];
  for (let r = 0; r < fit.rows; r++) for (let c = 0; c < fit.cols; c++) cells.push({ x: ox + c * w, y: oy + r * h });
  return cells;
}

export function planPrint(pageCount: number, pageW: number, pageH: number, s: BookletSettings): PrintPlan {
  const paper = SHEET_SIZES[s.sheetSize] ?? SHEET_SIZES.letter;

  if (s.imposition !== "saddle") {
    const sides: SheetSide[] = [];
    for (let i = 0; i < pageCount; i++) sides.push({ sheet: i + 1, side: "single", slots: [{ x: 0, y: 0, left: null, right: i }] });
    return {
      mode: "pages",
      sheetW: pageW,
      sheetH: pageH,
      scale: 1,
      pageW,
      pageH,
      rows: 1,
      cols: 1,
      sides,
      foldedSheets: 0,
      paperSheets: pageCount,
      signatures: [],
      instructions: [
        "Pages are in reading order, one per PDF page, at the booklet's trim size.",
        "Use this for a print shop or for reading on screen; choose “Saddle stitch” to print and fold it yourself.",
      ],
    };
  }

  const sheets = imposeSaddle(pageCount, s.pagesPerSignature);
  const signatures = signatureSizes(pageCount, s.pagesPerSignature);
  const fit = bestFit(pageW * 2, pageH, paper.w, paper.h, s.fillSheet);
  const cells = grid(fit, pageW * 2, pageH);
  const n = cells.length;
  const paperSheets = Math.ceil(sheets.length / n);
  // Cut-and-stack order: slot j of paper sheet p holds folded sheet j*P + p, so
  // after cutting the printed stack, the piles go one under the other in slot order.
  const sides: SheetSide[] = [];
  for (let p = 0; p < paperSheets; p++) {
    const front: Slot[] = [];
    const back: Slot[] = [];
    cells.forEach((cell, j) => {
      const folded = sheets[j * paperSheets + p];
      if (!folded) return;
      front.push({ ...cell, ...folded.front });
      // Turned over around the vertical axis, a column's back is in the mirrored column.
      const col = j % fit.cols;
      const row = Math.floor(j / fit.cols);
      const mirror = cells[row * fit.cols + (fit.cols - 1 - col)];
      back.push({ ...mirror, ...folded.back });
    });
    sides.push({ sheet: p + 1, side: "front", slots: front });
    sides.push({ sheet: p + 1, side: "back", slots: back });
  }

  const edge = fit.landscape ? "short" : "long";
  const instructions = [
    `Print double-sided on ${paper.label} (${fit.landscape ? "landscape" : "portrait"}), flipping on the ${edge} edge, at 100% / actual size.`,
  ];
  if (fit.scale < 0.999) {
    instructions.push(`The pages don't fit the paper at full size, so they're printed at ${Math.round(fit.scale * 100)}%.`);
  }
  if (n > 1) {
    instructions.push(
      `Each side holds ${n} spreads. Cut the printed stack along the marks, then put the piles under one another: top-left pile first, then the next, in reading order.`,
    );
  }
  instructions.push(
    signatures.length > 1
      ? `Fold each group of ${signatures.map((x) => x / 4).join(" / ")} sheets separately, keeping them in order, then stack the groups and staple or sew each through its fold.`
      : `Keep the sheets in order (sheet 1 outermost), fold the stack in half and staple through the fold.`,
  );
  return {
    mode: "saddle",
    sheetW: fit.sheetW,
    sheetH: fit.sheetH,
    scale: fit.scale,
    pageW,
    pageH,
    rows: fit.rows,
    cols: fit.cols,
    sides,
    foldedSheets: sheets.length,
    paperSheets,
    signatures,
    instructions,
  };
}
