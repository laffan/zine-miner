/**
 * Pictures turned to grayscale in the webview, for printers where colour turns
 * muddy and for e-ink readers. Shared by the PDF and EPUB writers.
 */
import type { StoredImage } from "../platform/db";

/** A grayscale JPEG copy of a picture (for printers where colour turns muddy). */
export async function grayscale(img: StoredImage): Promise<{ bytes: Uint8Array; type: "image/jpeg" }> {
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
