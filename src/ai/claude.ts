/**
 * The Anthropic client, called straight from the webview with the key the
 * user entered in Settings (the API allows browser access when asked for it
 * explicitly). The same code runs in the Tauri app and on GitHub Pages.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { AppSettings, ModelId } from "../platform/appSettings";

export function claudeClient(settings: AppSettings): Anthropic {
  if (!settings.apiKey.trim()) {
    throw new Error("Add your Anthropic API key in Settings to use the AI agent.");
  }
  return new Anthropic({
    apiKey: settings.apiKey.trim(),
    dangerouslyAllowBrowser: true,
    maxRetries: 3,
    timeout: 5 * 60_000,
  });
}

/**
 * Request fields shared by every call. Opus 5.5 and Sonnet 5.5 may decline a
 * request on policy grounds; "default" fallbacks let the API re-run it on the
 * model it picks for that case instead of returning a dead end.
 */
export function modelExtras(model: ModelId): { betas?: Anthropic.Beta.AnthropicBeta[]; fallbacks?: "default" } {
  if (model === "claude-opus-5-5" || model === "claude-sonnet-5-5") {
    return { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
  }
  return {};
}

export function describeApiError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected — check it in Settings.";
  if (e instanceof Anthropic.PermissionDeniedError) return `The API key isn't allowed to do this: ${e.message}`;
  if (e instanceof Anthropic.RateLimitError) return "Rate limited by the Anthropic API — wait a minute and try again.";
  if (e instanceof Anthropic.BadRequestError) return `The Anthropic API refused the request: ${e.message}`;
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach the Anthropic API — check the connection.";
  if (e instanceof Anthropic.APIError) return `Anthropic API error ${e.status ?? ""}: ${e.message}`;
  return e instanceof Error ? e.message : String(e);
}

/**
 * Reads a page through Claude's server-side web fetch tool. Only used by the
 * web build when the browser can't read a site and no proxy is configured:
 * the text arrives in the tool result itself, so the model never retypes it —
 * but pictures and most structure are lost on the way, so it's a fallback.
 */
export async function fetchViaClaude(
  settings: AppSettings,
  url: string,
  signal?: AbortSignal,
): Promise<{ text: string; title?: string }> {
  const client = claudeClient(settings);
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: "user",
      content: `Use the web_fetch tool to retrieve ${url} — once. When it returns, reply with the single word: done.`,
    },
  ];
  for (let turn = 0; turn < 3; turn++) {
    const res = await client.beta.messages.create(
      {
        model: settings.model,
        max_tokens: 2048,
        tools: [{ type: "web_fetch_20260318", name: "web_fetch", max_uses: 1 }],
        messages,
        output_config: { effort: "low" },
        ...modelExtras(settings.model),
      },
      { signal },
    );
    for (const block of res.content) {
      if (block.type !== "web_fetch_tool_result") continue;
      const c = block.content;
      if (c.type === "web_fetch_tool_result_error") throw new Error(`web fetch failed: ${c.error_code}`);
      const src = c.content.source;
      if (src.type === "text") return { text: src.data, title: c.content.title ?? undefined };
      throw new Error("web fetch returned a PDF, not a page");
    }
    if (res.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: res.content });
  }
  throw new Error("Claude didn't fetch the page");
}
