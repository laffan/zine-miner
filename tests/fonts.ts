import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bookFrom, makeFace, type FontFace } from "../src/booklet/fonts";
import { bundledFont, type StyleKey } from "../src/booklet/fontList";

const STYLES: StyleKey[] = ["regular", "bold", "italic", "boldItalic"];

/** A font book read straight from public/fonts, for layout tests in Node. */
export function testFontBook(families: string[]) {
  const loaded = new Map<string, FontFace>();
  for (const fam of families) {
    const def = bundledFont(fam)!;
    for (const st of STYLES) {
      const file = def.files[st] ?? def.files.regular!;
      const bytes = new Uint8Array(readFileSync(join(__dirname, "..", "public", "fonts", file)));
      loaded.set(`${fam}:${st}`, makeFace(fam, st, bytes, true));
    }
  }
  return bookFrom(loaded);
}
