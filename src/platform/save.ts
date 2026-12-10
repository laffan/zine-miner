/**
 * Getting a finished export (PDF or EPUB) off the screen, on each platform in its own way:
 * the system save panel in the app (falling back to the app's Documents
 * folder, which the Files app shows on iPad), the share sheet in mobile
 * Safari, and an ordinary download everywhere else.
 */
import { isIOS, isTauri } from "./env";

export interface SaveOutcome {
  saved: boolean;
  message: string;
}

export type FileKind = "pdf" | "epub";

const KINDS: Record<FileKind, { name: string; mime: string }> = {
  pdf: { name: "PDF", mime: "application/pdf" },
  epub: { name: "EPUB", mime: "application/epub+zip" },
};

export async function saveFile(bytes: Uint8Array, fileName: string, kind: FileKind): Promise<SaveOutcome> {
  if (isTauri) return saveNative(bytes, fileName, kind);
  return saveInBrowser(bytes, fileName, kind);
}

async function saveNative(bytes: Uint8Array, fileName: string, kind: FileKind): Promise<SaveOutcome> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const { writeFile, BaseDirectory } = await import("@tauri-apps/plugin-fs");
  try {
    const path = await save({
      defaultPath: fileName,
      filters: [{ name: KINDS[kind].name, extensions: [kind] }],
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

async function saveInBrowser(bytes: Uint8Array, fileName: string, kind: FileKind): Promise<SaveOutcome> {
  const { mime } = KINDS[kind];
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const file = new File([blob], fileName, { type: mime });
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
