/**
 * Device-level settings: which AI provider finds the posts, a key and model
 * for each, and the CORS proxy the web build routes page requests through.
 * Kept in localStorage on this device only — never in a project, so exporting
 * or sharing a project can't leak a key.
 */

export type Provider = "anthropic" | "openai";

export const PROVIDERS: { id: Provider; label: string; keyPlaceholder: string }[] = [
  { id: "anthropic", label: "Anthropic", keyPlaceholder: "sk-ant-…" },
  { id: "openai", label: "OpenAI", keyPlaceholder: "sk-…" },
];

export const MODELS: Record<Provider, { id: string; label: string }[]> = {
  anthropic: [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  ],
  openai: [
    { id: "gpt-6.2-astra", label: "GPT-6.2 Astra" },
    { id: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
    { id: "gpt-6.1-terra", label: "GPT-6.1 Terra" },
    { id: "gpt-6-luna", label: "GPT-6 Luna" },
  ],
};

/** Accepted by every model listed above (OpenAI's 6.2 models refuse "none"). */
export type Effort = "low" | "medium" | "high";

export interface AppSettings {
  provider: Provider;
  keys: Record<Provider, string>;
  models: Record<Provider, string>;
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
  provider: "anthropic",
  keys: { anthropic: "", openai: "" },
  models: { anthropic: "claude-opus-5-5", openai: "gpt-6.2-sol" },
  effort: "medium",
  proxyUrl: "",
  maxTurns: 30,
};

/** True when the chosen provider has a key, i.e. the agent can run. */
export function aiReady(s: AppSettings): boolean {
  return !!s.keys[s.provider]?.trim();
}

/** True when Claude's server-side web fetch can stand in for a blocked page read. */
export function claudeFetchAvailable(s: AppSettings): boolean {
  return s.provider === "anthropic" && !!s.keys.anthropic.trim();
}

function known(provider: Provider, model: unknown): model is string {
  return typeof model === "string" && MODELS[provider].some((m) => m.id === model);
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const p = JSON.parse(raw) as Partial<AppSettings> & { apiKey?: string; model?: string };
    const d = DEFAULT_SETTINGS;
    // Settings saved before there was a choice of provider held one Anthropic key and model.
    const keys = { ...d.keys, ...(p.keys ?? {}) };
    if (!p.keys && typeof p.apiKey === "string") keys.anthropic = p.apiKey;
    const models = { ...d.models, ...(p.models ?? {}) };
    if (!p.models && known("anthropic", p.model)) models.anthropic = p.model;
    for (const prov of Object.keys(models) as Provider[]) if (!known(prov, models[prov])) models[prov] = d.models[prov];
    return {
      provider: p.provider === "openai" || p.provider === "anthropic" ? p.provider : d.provider,
      keys,
      models,
      effort: p.effort === "low" || p.effort === "medium" || p.effort === "high" ? p.effort : d.effort,
      proxyUrl: typeof p.proxyUrl === "string" ? p.proxyUrl : d.proxyUrl,
      maxTurns: typeof p.maxTurns === "number" && p.maxTurns >= 3 ? Math.min(100, p.maxTurns) : d.maxTurns,
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(s: AppSettings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}
