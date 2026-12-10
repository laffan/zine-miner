/**
 * The OpenAI side of the agent: the Responses API, called with fetch from the
 * webview (api.openai.com answers cross-origin requests, so this works on
 * GitHub Pages as well as in the app).
 *
 * The conversation is kept here, not at OpenAI: every request sends the whole
 * history with `store: false`, and each response's output items — reasoning
 * included, which comes back encrypted when nothing is stored — are appended
 * to it unchanged, followed by the tool results.
 */
import type { AppSettings } from "../platform/appSettings";
import { log } from "../log";
import { sleep, type AgentSession, type SessionOptions, type ToolCall, type TurnStop } from "./session";

const ENDPOINT = "https://api.openai.com/v1/responses";
const RETRIES = 4;
/** Base backoff between retries; tests shorten it. */
export const retryTiming = { baseMs: 2000 };

type Item = { type?: string; [k: string]: unknown };

interface ContentPart {
  type: string;
  text?: string;
  refusal?: string;
}

interface ResponseBody {
  status?: "completed" | "incomplete" | "failed" | "in_progress" | "queued" | "cancelled";
  error?: { message?: string; code?: string } | null;
  incomplete_details?: { reason?: string } | null;
  output?: Item[];
  usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
}

export class OpenAIError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

function describe(status: number, message: string, code?: string): string {
  if (status === 401) return "OpenAI API key rejected";
  if (status === 429 && code === "insufficient_quota") return "OpenAI quota exceeded";
  if (status === 429) return "OpenAI API rate limit";
  if (status === 400) return `OpenAI API refused the request: ${message}`;
  return `OpenAI API error ${status}: ${message}`;
}

function retryable(status: number, code?: string): boolean {
  return (status === 429 && code !== "insufficient_quota") || status === 408 || status === 409 || status >= 500;
}

/** One Responses API call, retried with backoff on rate limits, server errors and dropped connections. */
export async function createResponse(key: string, body: Record<string, unknown>, signal: AbortSignal): Promise<ResponseBody> {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw new Error("cancelled");
    const timeout = AbortSignal.timeout(5 * 60_000);
    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.any([signal, timeout]),
      });
    } catch (e) {
      if (signal.aborted) throw new Error("cancelled");
      if (attempt >= RETRIES) throw new Error(timeout.aborted ? "OpenAI API timed out" : "OpenAI API unreachable");
      log.warn("agent", `OpenAI request failed (${(e as Error).message}); retrying`);
      await sleep(retryTiming.baseMs * 2 ** attempt, signal);
      continue;
    }
    if (res.ok) return (await res.json()) as ResponseBody;
    let message = res.statusText;
    let code: string | undefined;
    try {
      const j = (await res.json()) as { error?: { message?: string; code?: string; type?: string } };
      message = j.error?.message || message;
      code = j.error?.code || j.error?.type;
    } catch {
      /* not JSON */
    }
    if (attempt < RETRIES && retryable(res.status, code)) {
      log.warn("agent", `OpenAI API ${res.status}${code ? ` (${code})` : ""}; retrying`);
      await sleep(Math.min(30_000, retryTiming.baseMs * 2 ** attempt), signal);
      continue;
    }
    throw new OpenAIError(describe(res.status, message, code), res.status, code);
  }
}

function parseArgs(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function openaiSession(settings: AppSettings, o: SessionOptions): AgentSession {
  const key = settings.keys.openai.trim();
  if (!key) throw new Error("No OpenAI API key");
  const model = settings.models.openai;
  const tools = o.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters, strict: false }));
  // Stable guidance goes first as a developer message so the prefix stays cacheable.
  const input: Item[] = [
    { role: "developer", content: o.system },
    { role: "user", content: o.prompt },
  ];

  return {
    async turn(signal) {
      const res = await createResponse(
        key,
        { model, store: false, input, tools, reasoning: { effort: settings.effort }, max_output_tokens: 32_000 },
        signal,
      );
      if (res.status === "failed") throw new Error(`OpenAI API: ${res.error?.message ?? "the response failed"}`);
      const output = res.output ?? [];
      input.push(...output);

      const calls: ToolCall[] = [];
      const text: string[] = [];
      let refused = false;
      for (const item of output) {
        if (item.type === "function_call") {
          calls.push({ id: String(item.call_id), name: String(item.name), input: parseArgs(item.arguments) });
        } else if (item.type === "message") {
          for (const part of (item.content as ContentPart[] | undefined) ?? []) {
            if (part.type === "output_text" && part.text?.trim()) text.push(part.text.trim());
            if (part.type === "refusal") {
              refused = true;
              if (part.refusal) log.warn("agent", `refused: ${part.refusal}`);
            }
          }
        } else if (item.type === "reasoning") {
          const summary = ((item.summary as ContentPart[] | undefined) ?? []).map((s) => s.text ?? "").join("\n").trim();
          if (summary) log.agent("agent", summary.slice(0, 600));
        }
      }
      if (text.length) log.agent("agent", text.join("\n"));

      const reason = res.incomplete_details?.reason;
      const stop: TurnStop =
        res.status === "incomplete" && reason === "content_filter"
          ? "refusal"
          : res.status === "incomplete"
            ? "max_tokens"
            : refused && !calls.length
              ? "refusal"
              : calls.length
                ? "tool_use"
                : "end";
      const u = res.usage ?? {};
      return {
        calls,
        text: text.join("\n"),
        stop,
        usage: { input: u.input_tokens ?? 0, cached: u.input_tokens_details?.cached_tokens ?? 0, output: u.output_tokens ?? 0 },
      };
    },
    addResults(results) {
      for (const r of results) {
        input.push({ type: "function_call_output", call_id: r.id, output: r.isError ? `Error: ${r.content}` : r.content });
      }
    },
  };
}
