/**
 * Loads typefaces once and serves both renderers from the same bytes: fontkit
 * measures text for the layout (exactly as pdf-lib will when it draws it), the
 * PDF embeds the files, and the on-screen preview registers them as web fonts.
 * Widths are cached per word — a booklet repeats "the" a great many times.
 */
import { fontkit, type Font } from "./fontkit";
import { bundledFont, type StyleKey } from "./fontList";
import { listFonts } from "../platform/db";

export interface FontFace {
  /** `${familyId}:${style}` */
  key: string;
  family: string;
  style: StyleKey;
  bytes: Uint8Array;
  font: Font;
  /** CSS font-family name the preview uses. */
  css: string;
  /** Uploaded fonts are embedded whole; subsetting is only trusted on the bundled TTFs. */
  subset: boolean;
  ascent: number;
  descent: number;
}

const faces = new Map<string, Promise<FontFace>>();
const widthCache = new Map<string, number>();

function fontUrl(path: string): string {
  return new URL(`fonts/${path}`, document.baseURI).toString();
}

async function loadBytes(family: string, style: StyleKey): Promise<{ bytes: Uint8Array; subset: boolean; resolvedStyle: StyleKey }> {
  if (family.startsWith("custom:")) {
    const stored = (await listFonts()).find((f) => f.id === family.slice(7));
    if (!stored) throw new Error(`uploaded font ${family} is missing`);
    return { bytes: stored.bytes, subset: false, resolvedStyle: "regular" };
  }
  const def = bundledFont(family) ?? bundledFont("spectral")!;
  const resolvedStyle: StyleKey = def.files[style] ? style : "regular";
  const res = await fetch(fontUrl(def.files[resolvedStyle]!));
  if (!res.ok) throw new Error(`could not load font ${def.files[resolvedStyle]} (HTTP ${res.status})`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), subset: true, resolvedStyle };
}

/** A face from font file bytes (no CSS registration). */
export function makeFace(family: string, style: StyleKey, bytes: Uint8Array, subset: boolean): FontFace {
  const font = fontkit.create(bytes);
  return {
    key: `${family}:${style}`,
    family,
    style,
    bytes,
    font,
    css: `zm-${family.replace(/[^a-z0-9]/gi, "-")}-${style}`,
    subset,
    ascent: font.ascent / font.unitsPerEm,
    descent: -font.descent / font.unitsPerEm,
  };
}

export function loadFace(family: string, style: StyleKey): Promise<FontFace> {
  const key = `${family}:${style}`;
  let p = faces.get(key);
  if (!p) {
    p = (async () => {
      const { bytes, subset, resolvedStyle } = await loadBytes(family, style);
      if (resolvedStyle !== style) {
        // Single-style display faces: every style is the one file.
        const base = await loadFace(family, resolvedStyle);
        return { ...base, key, style };
      }
      const face = makeFace(family, style, bytes, subset);
      if (typeof document !== "undefined" && "fonts" in document) {
        const ff = new window.FontFace(face.css, bytes.slice().buffer as ArrayBuffer);
        await ff.load();
        document.fonts.add(ff);
      }
      return face;
    })();
    faces.set(key, p);
    p.catch(() => faces.delete(key));
  }
  return p;
}

export interface FontBook {
  face(family: string, style: StyleKey): FontFace;
  /** Width of `text` at 1pt. */
  width(face: FontFace, text: string): number;
  /** Drops characters the face has no glyph for (emoji, most CJK in Latin faces). */
  sanitize(face: FontFace, text: string): string;
}

const STYLES: StyleKey[] = ["regular", "bold", "italic", "boldItalic"];

/** Loads every style of the given families and returns a synchronous book for layout. */
export async function prepareFontBook(families: string[]): Promise<FontBook> {
  const loaded = new Map<string, FontFace>();
  const unique = Array.from(new Set(families));
  await Promise.all(
    unique.flatMap((fam) =>
      STYLES.map(async (st) => {
        try {
          loaded.set(`${fam}:${st}`, await loadFace(fam, st));
        } catch {
          loaded.set(`${fam}:${st}`, await loadFace("spectral", st));
        }
      }),
    ),
  );
  return bookFrom(loaded);
}

/** A synchronous font book over faces that are already loaded (keyed `family:style`). */
export function bookFrom(loaded: Map<string, FontFace>): FontBook {
  const glyphOk = new Map<string, boolean>();
  return {
    face(family, style) {
      return loaded.get(`${family}:${style}`) ?? loaded.get(`${family}:regular`) ?? loaded.values().next().value!;
    },
    width(face, text) {
      const k = face.key + "\u0000" + text;
      let w = widthCache.get(k);
      if (w === undefined) {
        const run = face.font.layout(text);
        let sum = 0;
        for (const g of run.glyphs) sum += g.advanceWidth;
        w = sum / face.font.unitsPerEm;
        if (widthCache.size > 400_000) widthCache.clear();
        widthCache.set(k, w);
      }
      return w;
    },
    sanitize(face, text) {
      let out = "";
      for (const ch of text) {
        const cp = ch.codePointAt(0)!;
        if (cp < 0x20) continue;
        if (cp === 0xa0 || cp === 0x2007 || cp === 0x202f) {
          out += " ";
          continue;
        }
        if (cp === 0xad || cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0xfeff || (cp >= 0xfe00 && cp <= 0xfe0f)) continue;
        const k = face.key + ":" + cp;
        let ok = glyphOk.get(k);
        if (ok === undefined) {
          ok = face.font.hasGlyphForCodePoint(cp);
          glyphOk.set(k, ok);
        }
        if (ok) out += ch;
        else if (cp === 0x2011 || cp === 0x2010) out += "-";
      }
      return out;
    },
  };
}
