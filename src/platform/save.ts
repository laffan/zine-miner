/**
 * Getting the finished PDF off the screen, on each platform in its own way:
 * the system save panel in the app (falling back to the app's Documents
 * folder, which the Files app shows on iPad), the share sheet in mobile
 * Safari, and an ordinary download everywhere else.
 */
import { isIOS, isTauri } from "./env";

export interface SaveOutcome {
  saved: boolean;
  message: string;
}

export async function savePdf(bytes: Uint8Array, fileName: string): Promise<SaveOutcome> {
  if (isTauri) return saveNative(bytes, fileName);
  return saveInBrowser(bytes, fileName);
}

async function saveNative(bytes: Uint8Array, fileName: string): Promise<SaveOutcome> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const { writeFile, BaseDirectory } = await import("@tauri-apps/plugin-fs");
  try {
    const path = await save({
      defaultPath: fileName,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (!path) return { saved: false, message: "Export cancelled." };
    await writeFile(path, bytes);
    return { saved: true, message: `Saved ${path}` };
  } catch (e) {
    if (!isIOS) throw e;
    // The document picker isn't available everywhere on iPadOS; the app's own
    // Documents folder always is, and Info.ios.plist makes it visible in Files.
    await writeFile(fileName, bytes, { baseDir: BaseDirectory.Document });
    return { saved: true, message: `Saved to Files › On My iPad › Zine Miner › ${fileName}` };
  }
}

async function saveInBrowser(bytes: Uint8Array, fileName: string): Promise<SaveOutcome> {
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
  const file = new File([blob], fileName, { type: "application/pdf" });
  if (isIOS && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return { saved: true, message: "Shared." };
    } catch (e) {
      if ((e as Error).name === "AbortError") return { saved: false, message: "Export cancelled." };
      // Fall through to a download.
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { saved: true, message: `Downloaded ${fileName}` };
}

export function safeFileName(name: string, ext: string): string {
  const base = name.trim().replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").slice(0, 80) || "booklet";
  return `${base}.${ext}`;
}
