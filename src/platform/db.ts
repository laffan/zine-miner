/**
 * Local persistence, the same in the browser and in the Tauri webview:
 * IndexedDB holds projects, each post's HTML/Markdown, downloaded pictures and
 * uploaded fonts. Nothing leaves the device.
 */
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { PostContent, Project } from "../types";

export interface StoredImage {
  url: string;
  /** JPEG or PNG bytes — the two formats a PDF can embed. */
  bytes: Uint8Array;
  type: "image/jpeg" | "image/png";
  width: number;
  height: number;
}

export interface StoredFont {
  id: string;
  name: string;
  bytes: Uint8Array;
}

interface ZineDB extends DBSchema {
  projects: { key: string; value: Project };
  content: { key: string; value: PostContent; indexes: { byProject: string } };
  images: { key: string; value: StoredImage };
  fonts: { key: string; value: StoredFont };
}

let dbPromise: Promise<IDBPDatabase<ZineDB>> | null = null;

function db(): Promise<IDBPDatabase<ZineDB>> {
  if (!dbPromise) {
    dbPromise = openDB<ZineDB>("zine-miner", 1, {
      upgrade(d) {
        d.createObjectStore("projects", { keyPath: "id" });
        const content = d.createObjectStore("content", { keyPath: "id" });
        content.createIndex("byProject", "projectId");
        d.createObjectStore("images", { keyPath: "url" });
        d.createObjectStore("fonts", { keyPath: "id" });
      },
    });
  }
  return dbPromise;
}

export async function listProjects(): Promise<Project[]> {
  const all = await (await db()).getAll("projects");
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function putProject(p: Project): Promise<void> {
  await (await db()).put("projects", p);
}

export async function deleteProject(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(["projects", "content"], "readwrite");
  await tx.objectStore("projects").delete(id);
  const idx = tx.objectStore("content").index("byProject");
  for (let cursor = await idx.openCursor(id); cursor; cursor = await cursor.continue()) {
    await cursor.delete();
  }
  await tx.done;
}

export async function getContent(id: string): Promise<PostContent | undefined> {
  return (await db()).get("content", id);
}

export async function putContent(c: PostContent): Promise<void> {
  await (await db()).put("content", c);
}

export async function deleteContent(ids: string[]): Promise<void> {
  const d = await db();
  const tx = d.transaction("content", "readwrite");
  await Promise.all(ids.map((id) => tx.store.delete(id)));
  await tx.done;
}

export async function getContents(ids: string[]): Promise<Map<string, PostContent>> {
  const d = await db();
  const tx = d.transaction("content", "readonly");
  const rows = await Promise.all(ids.map((id) => tx.store.get(id)));
  await tx.done;
  const out = new Map<string, PostContent>();
  rows.forEach((r) => r && out.set(r.id, r));
  return out;
}

export async function getImage(url: string): Promise<StoredImage | undefined> {
  return (await db()).get("images", url);
}

export async function putImage(img: StoredImage): Promise<void> {
  await (await db()).put("images", img);
}

export async function listFonts(): Promise<StoredFont[]> {
  return (await db()).getAll("fonts");
}

export async function putFont(f: StoredFont): Promise<void> {
  await (await db()).put("fonts", f);
}

export async function deleteFont(id: string): Promise<void> {
  await (await db()).delete("fonts", id);
}
