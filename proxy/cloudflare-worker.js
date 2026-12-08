/**
 * A small CORS proxy for the GitHub Pages build of Zine Miner.
 *
 * Browsers refuse to let a page on github.io read another site's HTML unless
 * that site opts in (CORS), and most blogs — Substack included — don't. The
 * desktop / iPad app fetches from native code and never needs this. The web
 * build sends its page and image requests through this worker instead:
 *
 *   https://<your-worker>.workers.dev/?url=<encoded target URL>
 *
 * Deploy: Cloudflare dashboard → Workers & Pages → Create → "Hello World"
 * worker → paste this file → Deploy. Then paste the worker's URL into
 * Zine Miner → Settings → "CORS proxy". The free tier is plenty.
 *
 * ALLOWED_ORIGINS keeps strangers from using your worker as an open proxy:
 * put the origin your Zine Miner is served from (e.g. https://you.github.io).
 */
const ALLOWED_ORIGINS = [
  "https://laffan.github.io",
  "http://localhost:1420",
];

export default {
  async fetch(request) {
    const origin = request.headers.get("Origin") || "";
    const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
    const cors = {
      "Access-Control-Allow-Origin": allowOrigin,
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Accept, Content-Type",
      "Access-Control-Expose-Headers": "X-Final-Url, Content-Type, Retry-After",
      "Vary": "Origin",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    // Browsers always send Origin on a cross-origin fetch; anything without
    // one is not Zine Miner.
    if (!ALLOWED_ORIGINS.includes(origin)) {
      return new Response("origin not allowed", { status: 403, headers: cors });
    }

    const target = new URL(request.url).searchParams.get("url");
    let url;
    try {
      url = new URL(target || "");
    } catch {
      return new Response("missing or invalid ?url=", { status: 400, headers: cors });
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return new Response("only http(s) URLs", { status: 400, headers: cors });
    }

    const upstream = await fetch(url.toString(), {
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
        "Accept": request.headers.get("Accept") || "*/*",
      },
    });
    const headers = new Headers(cors);
    const type = upstream.headers.get("Content-Type");
    if (type) headers.set("Content-Type", type);
    const retryAfter = upstream.headers.get("Retry-After");
    if (retryAfter) headers.set("Retry-After", retryAfter);
    headers.set("X-Final-Url", upstream.url);
    return new Response(upstream.body, { status: upstream.status, headers });
  },
};
