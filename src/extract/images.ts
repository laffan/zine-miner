/**
 * Collecting a post's pictures. Each one is downloaded once, decoded in the
 * webview, scaled to a sensible print resolution and stored as JPEG or PNG —
 * the two formats a PDF can carry — along with its pixel size, which the
 * layout needs before it can place it.
 */
import { getImage, putImage, type StoredImage } from "../platform/db";
import { NetError, netFetch, proxyConfigured } from "../platform/net";

/** Longest side kept. ~2000px is 300dpi across a 6.5in column. */
const MAX_PX = 2000;
const inflight = new Map<string, Promise<StoredImage | null>>();
const objectUrls = new Map<string, string>();

export async function collectImage(url: string, signal?: AbortSignal): Promise<StoredImage | null> {
  const known = await getImage(url);
  if (known) return known;
  let p = inflight.get(url);
  if (!p) {
    p = download(url, signal).finally(() => inflight.delete(url));
    inflight.set(url, p);
  }
  return p;
}

async function download(url: string, signal?: AbortSignal): Promise<StoredImage | null> {
  const opts = { accept: "image/jpeg,image/png,image/webp,image/gif,image/*;q=0.8", timeoutMs: 45_000, signal };
  let res;
  try {
    res = await netFetch(url, opts);
  } catch (e) {
    // Some image hosts refuse browsers they don't like (hotlink rules, bot
    // filters) while answering a plain server request; the proxy is one.
    if (!(e instanceof NetError && e.kind === "http" && proxyConfigured())) throw e;
    res = await netFetch(url, { ...opts, forceProxy: true });
  }
  const raw = await res.bytes();
  const img = await normalize(raw, res.contentType);
  if (!img) return null;
  const stored: StoredImage = { url, ...img };
  await putImage(stored);
  return stored;
}

function sniff(bytes: Uint8Array): "image/jpeg" | "image/png" | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  return null;
}

async function normalize(
  raw: Uint8Array,
  contentType: string,
): Promise<Omit<StoredImage, "url"> | null> {
  const blob = new Blob([raw as BlobPart], { type: contentType || undefined });
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    return null; // SVG, a broken file, or HTML served in place of a picture
  }
  try {
    const { width, height } = bitmap;
    if (width <= 3 || height <= 3) return null; // tracking pixel / spacer
    const kind = sniff(raw);
    // JPEG and PNG within the size limit go in untouched.
    if (kind && Math.max(width, height) <= MAX_PX) {
      return { bytes: raw, type: kind, width, height };
    }
    const scale = Math.min(1, MAX_PX / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const keepAlpha = kind === "image/png";
    if (!keepAlpha) {
      ctx.fillStyle = "#ffffff"; // JPEG has no transparency
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(bitmap, 0, 0, w, h);
    const type = keepAlpha ? "image/png" : "image/jpeg";
    const out: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.86));
    if (!out) return null;
    return { bytes: new Uint8Array(await out.arrayBuffer()), type, width: w, height: h };
  } finally {
    bitmap.close();
  }
}

/** A URL the webview can display for a stored picture (cached per session). */
export function storedImageUrl(img: StoredImage): string {
  let u = objectUrls.get(img.url);
  if (!u) {
    u = URL.createObjectURL(new Blob([img.bytes as BlobPart], { type: img.type }));
    objectUrls.set(img.url, u);
  }
  return u;
}

/** Image URLs referenced by a Markdown body, in order, without repeats. */
export function markdownImageUrls(md: string): string[] {
  const out: string[] = [];
  const re = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
  for (let m = re.exec(md); m; m = re.exec(md)) {
    if (!out.includes(m[1])) out.push(m[1]);
  }
  return out;
}
