/**
 * Every request to a blog goes through here, so the rest of the app never has
 * to care where it's running:
 *
 * - **Tauri (macOS / iPad):** the request is made by Rust through
 *   `tauri-plugin-http`, which isn't subject to CORS.
 * - **Browser (GitHub Pages / `vite dev`):** a direct request is tried first —
 *   some sites (WordPress's REST API, most image CDNs) allow it. If the browser
 *   blocks it and a proxy is configured in Settings, the request is repeated
 *   through the proxy. A host that needed the proxy once goes straight to it
 *   afterwards.
 */
import { isTauri } from "./env";
import { loadSettings } from "./appSettings";

export type NetErrorKind = "cors" | "http" | "network" | "timeout" | "aborted";

export class NetError extends Error {
  constructor(
    message: string,
    readonly kind: NetErrorKind,
    readonly status?: number,
  ) {
    super(message);
    this.name = "NetError";
  }
}

export interface FetchedResponse {
  /** Where the request ended up after redirects. */
  url: string;
  status: number;
  contentType: string;
  /** Seconds from a Retry-After header, when there was one. */
  retryAfter?: number;
  text(): Promise<string>;
  bytes(): Promise<Uint8Array>;
}

export interface FetchOptions {
  accept?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Return non-2xx responses instead of throwing. */
  allowErrorStatus?: boolean;
  /** Browser build: skip the direct attempt and go through the CORS proxy. */
  forceProxy?: boolean;
}

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Version/17.5 Safari/605.1.15";

/** Hosts the browser has refused to read directly this session. */
const needsProxy = new Set<string>();

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;
let tauriFetch: FetchFn | null = null;

async function nativeFetch(): Promise<FetchFn> {
  if (!tauriFetch) {
    const mod = await import("@tauri-apps/plugin-http");
    tauriFetch = mod.fetch as unknown as FetchFn;
  }
  return tauriFetch;
}

export function proxyConfigured(): boolean {
  return !isTauri && loadSettings().proxyUrl.trim() !== "";
}

/** True when this build can read arbitrary sites (natively, or through a proxy). */
export function canReadAnySite(): boolean {
  return isTauri || proxyConfigured();
}

function proxied(url: string): string {
  const base = loadSettings().proxyUrl.trim();
  if (base.includes("{url}")) return base.replace("{url}", encodeURIComponent(url));
  return base + (base.includes("?") ? "&" : "?") + "url=" + encodeURIComponent(url);
}

function withTimeout(opts: FetchOptions): { signal: AbortSignal; done: () => void } {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new NetError("timed out", "timeout")), opts.timeoutMs ?? 45_000);
  const onAbort = () => ctrl.abort(opts.signal?.reason);
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: ctrl.signal,
    done: () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    },
  };
}

function wrap(res: Response, finalUrl: string): FetchedResponse {
  const ra = Number(res.headers.get("retry-after"));
  return {
    url: finalUrl,
    status: res.status,
    contentType: res.headers.get("content-type") ?? "",
    retryAfter: Number.isFinite(ra) && ra > 0 ? ra : undefined,
    text: () => res.text(),
    bytes: async () => new Uint8Array(await res.arrayBuffer()),
  };
}

function check(res: FetchedResponse, url: string, opts: FetchOptions): FetchedResponse {
  if (!opts.allowErrorStatus && (res.status < 200 || res.status >= 300)) {
    throw new NetError(`HTTP ${res.status} for ${url}`, "http", res.status);
  }
  return res;
}

/** Hosts that answered "slow down", and until when to leave them alone. */
const hostPause = new Map<string, number>();

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new NetError("cancelled", "aborted"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new NetError("cancelled", "aborted"));
      },
      { once: true },
    );
  });
}

/**
 * Fetches a URL from wherever this build is allowed to. Sites that rate-limit
 * (Substack answers 429 after a burst) are waited out: every request to that
 * host pauses, then the request is repeated, up to four times.
 */
export async function netFetch(url: string, opts: FetchOptions = {}): Promise<FetchedResponse> {
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    /* fetchOnce reports it */
  }
  for (let attempt = 0; ; attempt++) {
    const until = hostPause.get(host) ?? 0;
    if (until > Date.now()) await sleep(until - Date.now() + Math.random() * 400, opts.signal);
    const res = await fetchOnce(url, { ...opts, allowErrorStatus: true });
    if ((res.status === 429 || res.status === 503) && attempt < 4) {
      const wait = Math.min(60, res.retryAfter ?? 4 * 2 ** attempt) * 1000;
      hostPause.set(host, Math.max(hostPause.get(host) ?? 0, Date.now() + wait));
      continue;
    }
    return check(res, url, opts);
  }
}

async function fetchOnce(url: string, opts: FetchOptions = {}): Promise<FetchedResponse> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new NetError(`not a valid URL: ${url}`, "network");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new NetError(`only http(s) URLs can be fetched: ${url}`, "network");
  }
  if (opts.signal?.aborted) throw new NetError("cancelled", "aborted");
  const accept = opts.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

  if (isTauri) {
    const f = await nativeFetch();
    const t = withTimeout(opts);
    try {
      const res = await f(parsed.toString(), {
        method: "GET",
        headers: { Accept: accept, "User-Agent": BROWSER_UA, "Accept-Language": "en;q=0.9,*;q=0.5" },
        signal: t.signal,
      });
      return check(wrap(res, res.url || parsed.toString()), url, opts);
    } catch (e) {
      throw asNetError(e, opts);
    } finally {
      t.done();
    }
  }

  const host = parsed.host;
  const proxy = loadSettings().proxyUrl.trim();

  if ((!needsProxy.has(host) && !opts.forceProxy) || !proxy) {
    const t = withTimeout(opts);
    try {
      const res = await fetch(parsed.toString(), {
        mode: "cors",
        credentials: "omit",
        headers: { Accept: accept },
        signal: t.signal,
        referrerPolicy: "no-referrer",
      });
      return check(wrap(res, res.url || parsed.toString()), url, opts);
    } catch (e) {
      if (e instanceof NetError) throw e;
      const err = asNetError(e, opts);
      if (err.kind !== "network") throw err;
      // A TypeError from fetch is how the browser reports a CORS refusal (it
      // won't say which). Treat it as one and try the proxy.
      needsProxy.add(host);
      if (!proxy) {
        throw new NetError(
          `The browser blocked reading ${host} (cross-origin). Add a CORS proxy in Settings, or use the desktop / iPad app.`,
          "cors",
        );
      }
    } finally {
      t.done();
    }
  }

  const t = withTimeout(opts);
  try {
    const res = await fetch(proxied(parsed.toString()), {
      credentials: "omit",
      headers: { Accept: accept },
      signal: t.signal,
    });
    const finalUrl = res.headers.get("x-final-url") || parsed.toString();
    return check(wrap(res, finalUrl), url, opts);
  } catch (e) {
    if (e instanceof NetError) throw e;
    const err = asNetError(e, opts);
    throw err.kind === "network"
      ? new NetError(`The CORS proxy could not be reached for ${host}: ${err.message}`, "network")
      : err;
  } finally {
    t.done();
  }
}

function asNetError(e: unknown, opts: FetchOptions): NetError {
  if (e instanceof NetError) return e;
  if (opts.signal?.aborted) return new NetError("cancelled", "aborted");
  const reason = (e as { name?: string })?.name;
  if (reason === "AbortError") return new NetError("timed out", "timeout");
  return new NetError(String((e as Error)?.message ?? e), "network");
}

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<{ url: string; text: string; contentType: string }> {
  const res = await netFetch(url, opts);
  return { url: res.url, text: await res.text(), contentType: res.contentType };
}

export async function fetchJson<T = unknown>(url: string, opts: FetchOptions = {}): Promise<{ url: string; data: T }> {
  const res = await netFetch(url, { accept: "application/json", ...opts });
  const text = await res.text();
  try {
    return { url: res.url, data: JSON.parse(text) as T };
  } catch {
    throw new NetError(`expected JSON from ${url}, got ${res.contentType || "something else"}`, "http", res.status);
  }
}
