/**
 * Device-level settings: the Anthropic key, which model the agent runs on, and
 * the CORS proxy the web build routes page requests through. Kept in
 * localStorage on this device only — never in a project, so exporting or
 * sharing a project can't leak the key.
 */

export const MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 — most capable ($4 / $20 per M tokens)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 — balanced ($2 / $10)" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 — fastest, cheapest ($0.10 / $0.50)" },
] as const;

export type ModelId = (typeof MODELS)[number]["id"];
export type Effort = "low" | "medium" | "high";

export interface AppSettings {
  apiKey: string;
  model: ModelId;
  effort: Effort;
  /**
   * Web build only. Either a URL the target is appended to as `?url=…`
   * (the bundled Cloudflare worker), or a template containing `{url}`.
   */
  proxyUrl: string;
  /** Upper bound on agent turns per discovery run. */
  maxTurns: number;
}

const KEY = "zine-miner.settings";

export const DEFAULT_SETTINGS: AppSettings = {
  apiKey: "",
  model: "claude-opus-5-5",
  effort: "medium",
  proxyUrl: "",
  maxTurns: 30,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    if (!MODELS.some((m) => m.id === merged.model)) merged.model = DEFAULT_SETTINGS.model;
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: AppSettings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}
