/**
 * Where a word may be broken with a hyphen (Liang's patterns, US English).
 * Only plain words are offered — nothing with digits, slashes or @ — and
 * never fewer than two letters before the break or three after it.
 */
import hyphen from "hyphen/en-us";

const cache = new Map<string, number[]>();
const WORD = /^([^\p{L}]*)([\p{L}’'‑-]+?)([^\p{L}]*)$/u;

export function hyphenPoints(text: string): number[] {
  if (text.length < 6) return [];
  let pts = cache.get(text);
  if (pts) return pts;
  pts = [];
  const m = WORD.exec(text);
  if (m && m[2].length >= 6 && !/[‑-]/.test(m[2])) {
    const core = m[2];
    const marked = hyphen.hyphenateSync(core);
    let i = 0;
    for (const ch of marked) {
      if (ch === "­") pts.push(i);
      else i += ch.length;
    }
    pts = pts.filter((p) => p >= 2 && core.length - p >= 3).map((p) => p + m[1].length);
  }
  if (cache.size > 50_000) cache.clear();
  cache.set(text, pts);
  return pts;
}
