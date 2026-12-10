// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runDiscovery, type DiscoverySink } from "../src/discover/agent";
import { DEFAULT_SETTINGS, loadSettings, type AppSettings } from "../src/platform/appSettings";
import { createResponse, retryTiming } from "../src/ai/openai";
import type { Candidate } from "../src/discover/candidate";

type Json = Record<string, any>;

function settings(p: Partial<AppSettings>): AppSettings {
  return { ...structuredClone(DEFAULT_SETTINGS), ...p };
}

function makeSink() {
  const posts: { url: string; title: string; date?: string }[] = [];
  const sink: DiscoverySink = {
    listPosts: () => posts,
    addPosts: (cands: Candidate[]) => {
      posts.push(...cands.map((c) => ({ url: c.url, title: c.title, date: c.date })));
      return { added: cands.length, duplicates: 0, skippedRemoved: 0 };
    },
    removePosts: () => 0,
    setPlatform: () => {},
    setName: () => {},
    setContentSelector: () => {},
    testExtract: async () => "ok",
    progress: () => {},
  };
  return { sink, posts };
}

/** Replaces fetch with a script of JSON responses and records each request body. */
function scriptFetch(replies: { status?: number; body: Json }[]) {
  const requests: { url: string; headers: Record<string, string>; body: Json }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const headers: Record<string, string> = {};
    new Headers(input instanceof Request ? input.headers : init?.headers).forEach((v, k) => (headers[k] = v));
    const raw = input instanceof Request ? await input.text() : String(init?.body ?? "");
    requests.push({ url, headers, body: raw ? JSON.parse(raw) : {} });
    const next = replies.shift();
    if (!next) throw new Error("no scripted reply left");
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return requests;
}

const usage = { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 40 } };

beforeEach(() => {
  localStorage.clear();
  retryTiming.baseMs = 1;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OpenAI agent", () => {
  it("runs the tool loop statelessly and replays every output item", async () => {
    const reasoning = { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "opaque" };
    const requests = scriptFetch([
      {
        body: {
          status: "completed",
          output: [
            reasoning,
            { type: "function_call", id: "fc_1", call_id: "call_1", name: "list_posts", arguments: "{}" },
            {
              type: "function_call",
              id: "fc_2",
              call_id: "call_2",
              name: "add_posts",
              arguments: JSON.stringify({ posts: [{ url: "https://ex.com/a", title: "A" }] }),
            },
          ],
          usage,
        },
      },
      {
        body: {
          status: "completed",
          output: [{ type: "function_call", id: "fc_3", call_id: "call_3", name: "finish", arguments: JSON.stringify({ summary: "Found 1 post." }) }],
          usage,
        },
      },
    ]);
    const { sink, posts } = makeSink();
    const s = settings({ provider: "openai", keys: { anthropic: "", openai: "sk-test" } });
    const res = await runDiscovery(s, { url: "https://ex.com", instructions: "", existingCount: 0 }, sink, new AbortController().signal);

    expect(res.summary).toBe("Found 1 post.");
    expect(res.turns).toBe(2);
    expect(res.inputTokens).toBe(200);
    expect(posts.map((p) => p.url)).toEqual(["https://ex.com/a"]);

    const [first, second] = requests;
    expect(first.url).toBe("https://api.openai.com/v1/responses");
    expect(first.headers.authorization).toBe("Bearer sk-test");
    expect(first.body.model).toBe("gpt-6.2-sol");
    expect(first.body.store).toBe(false);
    expect(first.body.reasoning).toEqual({ effort: "medium" });
    expect(first.body.input[0].role).toBe("developer");
    expect(first.body.input[0].content).toMatch(/post-finding agent/);
    expect(first.body.input[1]).toMatchObject({ role: "user" });
    expect(first.body.input[1].content).toMatch(/Source: https:\/\/ex\.com/);
    expect(first.body.tools.every((t: Json) => t.type === "function" && t.strict === false)).toBe(true);
    expect(first.body.tools.map((t: Json) => t.name)).toContain("finish");

    // History: prompt (2) + the three output items unchanged + two tool results.
    expect(second.body.input).toHaveLength(7);
    expect(second.body.input[2]).toEqual(reasoning);
    expect(second.body.input.slice(5)).toEqual([
      { type: "function_call_output", call_id: "call_1", output: expect.stringContaining("0 posts") },
      { type: "function_call_output", call_id: "call_2", output: expect.stringContaining("Added 1") },
    ]);
  });

  it("maps incomplete and refused responses to stop reasons", async () => {
    const s = settings({ provider: "openai", keys: { anthropic: "", openai: "sk-test" } });
    scriptFetch([{ body: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [], usage } }]);
    const r1 = await runDiscovery(s, { url: "https://ex.com", instructions: "", existingCount: 0 }, makeSink().sink, new AbortController().signal);
    expect(r1.turns).toBe(1);

    scriptFetch([{ body: { status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "refusal", refusal: "no" }] }], usage } }]);
    await expect(
      runDiscovery(s, { url: "https://ex.com", instructions: "", existingCount: 0 }, makeSink().sink, new AbortController().signal),
    ).rejects.toThrow(/declined/);
  });

  it("retries server errors and rate limits, but not a missing quota or a bad key", async () => {
    const signal = new AbortController().signal;
    scriptFetch([
      { status: 500, body: { error: { message: "boom" } } },
      { status: 429, body: { error: { message: "slow down", code: "rate_limit_exceeded" } } },
      { body: { status: "completed", output: [] } },
    ]);
    await expect(createResponse("k", {}, signal)).resolves.toMatchObject({ status: "completed" });

    scriptFetch([{ status: 429, body: { error: { message: "no money", code: "insufficient_quota" } } }]);
    await expect(createResponse("k", {}, signal)).rejects.toThrow("OpenAI quota exceeded");

    scriptFetch([{ status: 401, body: { error: { message: "bad key" } } }]);
    await expect(createResponse("k", {}, signal)).rejects.toThrow("OpenAI API key rejected");
  });
});

describe("Anthropic agent", () => {
  it("still runs the same loop through the Messages API", async () => {
    const msg = (content: Json[], stop: string) => ({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-opus-5-5",
      content,
      stop_reason: stop,
      stop_sequence: null,
      usage: { input_tokens: 50, output_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 0 },
    });
    const requests = scriptFetch([
      { body: msg([{ type: "tool_use", id: "tu_1", name: "list_posts", input: {} }], "tool_use") },
      { body: msg([{ type: "tool_use", id: "tu_2", name: "finish", input: { summary: "Done." } }], "tool_use") },
    ]);
    const s = settings({ provider: "anthropic", keys: { anthropic: "sk-ant-test", openai: "" } });
    const res = await runDiscovery(s, { url: "https://ex.com", instructions: "", existingCount: 0 }, makeSink().sink, new AbortController().signal);
    expect(res.summary).toBe("Done.");
    expect(requests[0].url).toMatch(/api\.anthropic\.com\/v1\/messages/);
    expect(requests[0].body.tools[0]).toMatchObject({ name: "probe_site", input_schema: { type: "object" } });
    expect(requests[0].body.model).toBe("claude-opus-5-5");
    const turn2 = requests[1].body.messages;
    expect(turn2).toHaveLength(3);
    expect(turn2[2].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "tu_1" });
  });
});

describe("settings", () => {
  it("carries a key saved before there was a provider choice over to Anthropic", () => {
    localStorage.setItem("zine-miner.settings", JSON.stringify({ apiKey: "sk-ant-old", model: "claude-sonnet-5-5", effort: "high", proxyUrl: "", maxTurns: 20 }));
    const s = loadSettings();
    expect(s.provider).toBe("anthropic");
    expect(s.keys).toEqual({ anthropic: "sk-ant-old", openai: "" });
    expect(s.models).toEqual({ anthropic: "claude-sonnet-5-5", openai: "gpt-6.2-sol" });
    expect(s.effort).toBe("high");
    expect(s.maxTurns).toBe(20);
  });

  it("falls back to a known model when a stored one is gone", () => {
    localStorage.setItem("zine-miner.settings", JSON.stringify({ provider: "openai", keys: { anthropic: "", openai: "k" }, models: { anthropic: "x", openai: "gpt-4" } }));
    expect(loadSettings().models).toEqual({ anthropic: "claude-opus-5-5", openai: "gpt-6.2-sol" });
  });
});
