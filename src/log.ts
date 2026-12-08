/**
 * The activity log: agent turns, fetches, failures. Kept in memory for the
 * session and shown in the log pane, so a post that came out wrong can be
 * traced back to the request that produced it.
 */
import type { LogEntry } from "./types";

type Listener = (entries: LogEntry[]) => void;

const MAX = 2000;
let entries: LogEntry[] = [];
let nextId = 1;
const listeners = new Set<Listener>();

function push(level: LogEntry["level"], scope: string, message: string) {
  entries = [...entries.slice(-(MAX - 1)), { id: nextId++, at: Date.now(), level, scope, message }];
  listeners.forEach((l) => l(entries));
  if (level === "error") console.error(`[${scope}] ${message}`);
}

export const log = {
  info: (scope: string, message: string) => push("info", scope, message),
  warn: (scope: string, message: string) => push("warn", scope, message),
  error: (scope: string, message: string) => push("error", scope, message),
  agent: (scope: string, message: string) => push("agent", scope, message),
};

export function subscribeLog(l: Listener): () => void {
  listeners.add(l);
  l(entries);
  return () => listeners.delete(l);
}

export function clearLog() {
  entries = [];
  listeners.forEach((l) => l(entries));
}

export function logText(): string {
  return entries
    .map((e) => `${new Date(e.at).toISOString()} ${e.level.toUpperCase()} [${e.scope}] ${e.message}`)
    .join("\n");
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
