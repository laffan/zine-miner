# Zine Miner

Turn the posts of a blog or Substack — one source or several — into a booklet you can print, fold and staple.

It combines two earlier projects: the AI mode of [sub-digest](https://github.com/laffan/sub-digest), which finds a site's posts and retrieves their full text, and the Markdown-to-booklet pages of [printfold](https://github.com/laffan/printfold).

The same code runs three ways:

| | How sites are read | Where it lives |
|---|---|---|
| **iPad / macOS app** (Tauri 2) | Natively, from Rust — no CORS limits | `src-tauri/` |
| **Website** (GitHub Pages) | From the browser, through a small CORS proxy you run | `docs/` (built), served by Pages |
| **`npm run dev`** | Same as the website | `http://localhost:1420` |

## How it works

1. **Find the posts.** Add a source (a Substack, a WordPress blog, any blog). With an Anthropic API key, a Claude agent sizes up the site and builds the post list with tools that run on your device: it probes the site, runs the collector that reaches the whole archive (Substack archive API, WordPress REST API, feeds, sitemaps), or reads archive pages and follows their pagination. It applies any instructions you give it ("only 2023", "skip the podcast episodes", "the 20 most recent") and test-extracts a post or two to check the text comes out whole. Without a key, the app runs the Substack / WordPress / Blogger collectors or the site's feed directly.
2. **Extract each post.** Code, not the model, gets the text: the body a platform API already returned, Substack's per-post API, or the post's page cut down to the article (Readability, with a CSS-selector override per source). Subscribe boxes, share bars and comment sections are stripped. No model writes or retypes post content.
3. **Convert to Markdown and collect the pictures.** HTML becomes Markdown (Turndown); figure captions are kept. Pictures are downloaded once, scaled to print resolution and stored on the device, so the booklet works offline.
4. **Lay out the booklet.** Markdown is set into pages with the fonts the PDF will embed, measured the way the PDF draws them, so the preview matches the print. Page size, margins, typeface, size, line height, paragraph spacing, indents, justification and hyphenation, picture size, cover, contents, bylines, page numbers and running heads are all adjustable.
5. **Export a PDF**, either imposed for saddle stitching (pages arranged on sheets so the printed, folded stack reads in order, with fold and crop marks, optional signatures, and several spreads per sheet when they fit) or in plain reading order.

## Using it

- **☰ (top left)** opens the project drawer: each project is one booklet, stored on the device.
- **Sources** (left) lists each source with its posts underneath. Drag the grip to reorder posts — also between sources — or whole sources. **×** leaves a post out (and later discovery runs won't bring it back). **+ Add a post by URL** adds one by hand. The **⋯** menu on a source finds more posts, retries failures, downloads again, or edits the source (name, agent instructions, article selector).
- **HTML · Side by side · Markdown** (top) show the selected post as the site published it and as the Markdown the booklet is set from. The Markdown is editable; edits are saved as you type and marked so a re-download asks first.
- **Booklet** (top) shows the pages as facing spreads, with the style panel on the right. Double-click a page to jump to its post.
- **Export** (top right) builds the PDF, tells you how to print it, and saves it — the save panel on macOS, the Files app / share sheet on iPad, a download in the browser.
- **Activity** (pulse icon) shows the agent's turns, fetches and errors.
- **Settings** (gear) holds the API key, the model (Opus 5.5 by default; Sonnet 5.5 and Haiku 5.5 are cheaper), effort, and — on the website — the CORS proxy address.

The API key is kept in the browser's / app's local storage on that device only and is sent only to `api.anthropic.com`. It is never stored in a project.

## The website (GitHub Pages)

A built copy of the web app is committed in **`docs/`**. To publish it:

1. On GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**.
2. Pick the branch (e.g. `main` once this is merged) and the **`/docs`** folder, then **Save**.
3. The site appears at `https://laffan.github.io/zine-miner/` after a minute or so.

After changing the code, rebuild it with `npm run build:pages` and commit `docs/`. If you'd rather have GitHub rebuild on every push, `deploy/github-pages-workflow.yml` does that: copy it to `.github/workflows/pages.yml` (on GitHub: *Add file → Create new file*) and point Pages at the `gh-pages` branch instead.

### The CORS proxy

A web page may only read another site if that site allows it. Substack and most blogs don't, so the website sends those requests through a proxy you control. `proxy/cloudflare-worker.js` is one, for Cloudflare's free tier:

1. In the Cloudflare dashboard: **Workers & Pages → Create → Create Worker**, deploy the "Hello World" starter, then **Edit code** and replace it with `proxy/cloudflare-worker.js`.
2. Check `ALLOWED_ORIGINS` at the top lists the origin you serve Zine Miner from (`https://laffan.github.io` is already there). Requests from anywhere else are refused, so it isn't an open proxy.
3. **Deploy**, copy the worker's address (`https://….workers.dev`) and paste it into Zine Miner → **Settings → CORS proxy**.

Without a proxy the website still works for sites that allow cross-origin reading (WordPress's REST API, some feeds), and — with an API key — reads other posts through Claude's server-side web fetch. That fallback returns text only, so pictures are lost. The iPad / macOS app needs none of this.

## The iPad and macOS app

Requirements: Node 20+, [Rust](https://rustup.rs), Xcode (with the iOS platform for iPad), and the [Tauri prerequisites for macOS](https://v2.tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri dev          # macOS window with hot reload
npm run tauri build        # macOS .app / .dmg in src-tauri/target/release/bundle

npm run ios:init           # once: creates src-tauri/gen/apple (the Xcode project)
npm run ios:dev            # iPad simulator, or a connected iPad
npm run ios:build          # release build; set your signing team in Xcode first
```

For a physical iPad, open `src-tauri/gen/apple/*.xcodeproj` once and choose your team under *Signing & Capabilities*. Exported PDFs are saved where you pick in the save panel; if the system panel isn't available they go to the app's Documents folder, which shows up in the Files app under *On My iPad → Zine Miner* (`Info.ios.plist` turns that on).

## Development

```sh
npm install
npm run dev          # http://localhost:1420
npm test             # imposition, Markdown parsing, layout and PDF tests (Vitest)
npm run typecheck
npm run build        # dist/ — what the Tauri app bundles
npm run build:pages  # docs/ — what GitHub Pages serves
npm run fonts        # re-download the bundled typefaces
```

```
src/
  discover/   finding posts: probe, Substack / WordPress / feed / sitemap collectors, the agent loop, the no-key path
  extract/    article extraction, cleanup, Markdown conversion, picture collection
  booklet/    Markdown → blocks → pages (layout.ts), imposition (impose.ts), PDF (pdf.ts), fonts
  ai/         the Anthropic client and the web-fetch fallback
  platform/   network (Tauri / direct / proxy), IndexedDB storage, saving files, settings
  ui/         React components
  store.ts    app state and the discovery / extraction jobs
proxy/        the Cloudflare Worker CORS proxy
src-tauri/    the native shell (http, dialog, fs, opener plugins)
public/fonts/ bundled typefaces, each with its licence (SIL OFL)
```

## Limits worth knowing

- Paywalled posts only come with the text the site shows without a subscription; they're marked in the post view.
- Without an API key, sites other than Substack, WordPress (with its API on) and Blogger only yield what their feed carries — often the latest 10–20 posts.
- Hyphenation uses US English patterns; turn it off in the style panel for other languages.
- Substack rate-limits bursts of requests; the app waits and retries, so a large archive can take a minute or two to download.
- Embedded video and audio become a line with their address; tables are set in simple ruled columns.
