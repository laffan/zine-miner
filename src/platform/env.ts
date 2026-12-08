/**
 * Where the app is running. The Tauri build (macOS, iPadOS) can fetch any page
 * from native code; the GitHub Pages build is an ordinary website and has to
 * live with the browser's cross-origin rules.
 */
export const isTauri: boolean =
  typeof window !== "undefined" &&
  ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);

export const isIOS: boolean =
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    // iPadOS reports itself as a Mac; touch support gives it away.
    (navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1));

export function newId(): string {
  return crypto.randomUUID();
}

/** Opens a web page outside the app: the system browser in Tauri, a new tab on the web. */
export async function openExternal(url: string): Promise<void> {
  if (isTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
