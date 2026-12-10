/**
 * What the post-finding agent needs from a model provider: a conversation it
 * can advance one turn at a time, that reports the tool calls the model made
 * and takes their results back. Anthropic's Messages API and OpenAI's
 * Responses API each implement it; the agent loop doesn't know which it has.
 */
import type { AppSettings } from "../platform/appSettings";
import { anthropicSession } from "./claude";
import { openaiSession } from "./openai";

/** A function the model may call; `parameters` is a JSON Schema object. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResult {
  id: string;
  content: string;
  isError?: boolean;
}

export type TurnStop = "tool_use" | "end" | "max_tokens" | "refusal" | "pause";

export interface Turn {
  calls: ToolCall[];
  /** The model's visible text this turn. */
  text: string;
  stop: TurnStop;
  usage: { input: number; cached: number; output: number };
}

export interface AgentSession {
  turn(signal: AbortSignal): Promise<Turn>;
  addResults(results: ToolResult[]): void;
}

export interface SessionOptions {
  system: string;
  prompt: string;
  tools: ToolSpec[];
  /** Anthropic only: let the model read pages through Claude's server-side web fetch. */
  serverFetch?: boolean;
}

export function openSession(settings: AppSettings, options: SessionOptions): AgentSession {
  return settings.provider === "openai" ? openaiSession(settings, options) : anthropicSession(settings, options);
}

/** Resolves after `ms`, or rejects as soon as `signal` aborts. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("cancelled"));
    const t = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(t);
      reject(new Error("cancelled"));
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}
