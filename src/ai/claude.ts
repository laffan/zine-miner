/**
 * The Anthropic client, called straight from the webview with the key the
 * user entered in Settings (the API allows browser access when asked for it
 * explicitly). The same code runs in the Tauri app and on GitHub Pages.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { AppSettings } from "../platform/appSettings";
import { log } from "../log";
import type { AgentSession, SessionOptions, ToolCall, TurnStop } from "./session";

export function claudeClient(settings: AppSettings): Anthropic {
  const key = settings.keys.anthropic.trim();
  if (!key) throw new Error("No Anthropic API key");
  return new Anthropic({
    apiKey: key,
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
export function modelExtras(model: string): { betas?: Anthropic.Beta.AnthropicBeta[]; fallbacks?: "default" } {
  if (model === "claude-opus-5-5" || model === "claude-sonnet-5-5") {
    return { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
  }
  return {};
}

export function describeApiError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "Anthropic API key rejected";
  if (e instanceof Anthropic.PermissionDeniedError) return `Anthropic API: ${e.message}`;
  if (e instanceof Anthropic.RateLimitError) return "Anthropic API rate limit";
  if (e instanceof Anthropic.BadRequestError) return `Anthropic API refused the request: ${e.message}`;
  if (e instanceof Anthropic.APIConnectionError) return "Anthropic API unreachable";
  if (e instanceof Anthropic.APIError) return `Anthropic API error ${e.status ?? ""}: ${e.message}`;
  return e instanceof Error ? e.message : String(e);
}

export function anthropicSession(settings: AppSettings, o: SessionOptions): AgentSession {
  const client = claudeClient(settings);
  const model = settings.models.anthropic;
  const tools: Anthropic.Beta.BetaToolUnion[] = o.tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as Anthropic.Beta.BetaTool.InputSchema,
  }));
  if (o.serverFetch) tools.push({ type: "web_fetch_20260318", name: "web_fetch", max_uses: 20 });
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: o.prompt }];

  return {
    async turn(signal) {
      let res: Anthropic.Beta.BetaMessage;
      try {
        res = await client.beta.messages.create(
          {
            model,
            max_tokens: 16000,
            system: o.system,
            tools,
            messages,
            cache_control: { type: "ephemeral" },
            thinking: { type: "adaptive", display: "summarized" },
            output_config: { effort: settings.effort },
            ...modelExtras(model),
          },
          { signal },
        );
      } catch (e) {
        if (signal.aborted) throw new Error("cancelled");
        throw new Error(describeApiError(e));
      }
      for (const block of res.content) {
        if (block.type === "thinking" && block.thinking.trim()) log.agent("agent", block.thinking.trim().slice(0, 600));
        if (block.type === "text" && block.text.trim()) log.agent("agent", block.text.trim());
        if (block.type === "fallback") log.warn("agent", `${block.from.model} declined; continued on ${block.to.model}`);
      }
      messages.push({ role: "assistant", content: res.content });
      const calls: ToolCall[] = res.content
        .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use")
        .map((b) => ({ id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> }));
      const text = res.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      const stop: TurnStop =
        res.stop_reason === "refusal"
          ? "refusal"
          : res.stop_reason === "pause_turn"
            ? "pause"
            : res.stop_reason === "max_tokens"
              ? "max_tokens"
              : calls.length
                ? "tool_use"
                : "end";
      const u = res.usage;
      const cached = u.cache_read_input_tokens ?? 0;
      return {
        calls,
        text,
        stop,
        usage: { input: (u.input_tokens ?? 0) + cached + (u.cache_creation_input_tokens ?? 0), cached, output: u.output_tokens ?? 0 },
      };
    },
    addResults(results) {
      messages.push({
        role: "user",
        content: results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.id, content: r.content, is_error: r.isError || undefined })),
      });
    },
  };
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
  const model = settings.models.anthropic;
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: "user",
      content: `Use the web_fetch tool to retrieve ${url} — once. When it returns, reply with the single word: done.`,
    },
  ];
  for (let turn = 0; turn < 3; turn++) {
    const res = await client.beta.messages.create(
      {
        model,
        max_tokens: 2048,
        tools: [{ type: "web_fetch_20260318", name: "web_fetch", max_uses: 1 }],
        messages,
        output_config: { effort: "low" },
        ...modelExtras(model),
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
