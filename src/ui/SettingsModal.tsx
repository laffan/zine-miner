import { useState } from "react";
import { useStore } from "../store";
import { MODELS, type AppSettings, type Effort, type ModelId } from "../platform/appSettings";
import { isTauri } from "../platform/env";
import { Icon } from "./icons";

export function SettingsModal() {
  const current = useStore((s) => s.settings);
  const save = useStore((s) => s.saveAppSettings);
  const setUi = useStore((s) => s.setUi);
  const [s, setS] = useState<AppSettings>(current);
  const [show, setShow] = useState(false);
  const close = () => setUi({ settingsOpen: false });
  const patch = (p: Partial<AppSettings>) => setS((x) => ({ ...x, ...p }));

  return (
    <div className="modal-scrim" onClick={close}>
      <div className="modal" role="dialog" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Settings</h2>
          <button className="icon-btn" aria-label="Close" onClick={close}>
            <Icon.close />
          </button>
        </div>
        <form
          className="modal-body form"
          onSubmit={(e) => {
            e.preventDefault();
            save({ ...s, apiKey: s.apiKey.trim(), proxyUrl: s.proxyUrl.trim() });
            close();
          }}
        >
          <fieldset>
            <legend>Claude (finds the posts)</legend>
            <label>
              Anthropic API key
              <span className="row">
                <input
                  type={show ? "text" : "password"}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder="sk-ant-…"
                  value={s.apiKey}
                  onChange={(e) => patch({ apiKey: e.target.value })}
                />
                <button type="button" className="btn small" onClick={() => setShow((v) => !v)}>
                  {show ? "Hide" : "Show"}
                </button>
              </span>
              <small className="muted">
                Stored on this device only and sent only to api.anthropic.com. Without a key, posts are still collected from Substack,
                WordPress and Blogger archives and from feeds — the agent is for everything else, and for following instructions.
              </small>
            </label>
            <label>
              Model
              <select value={s.model} onChange={(e) => patch({ model: e.target.value as ModelId })}>
                {MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="row">
              <label>
                Effort
                <select value={s.effort} onChange={(e) => patch({ effort: e.target.value as Effort })}>
                  <option value="low">Low — quicker, fewer tokens</option>
                  <option value="medium">Medium</option>
                  <option value="high">High — more thorough</option>
                </select>
              </label>
              <label>
                Most agent turns per run
                <input type="number" min={3} max={100} value={s.maxTurns} onChange={(e) => patch({ maxTurns: Math.max(3, Math.min(100, Number(e.target.value) || 30)) })} />
              </label>
            </div>
          </fieldset>

          <fieldset>
            <legend>Reading other sites</legend>
            {isTauri ? (
              <p className="small">The app reads sites directly; no proxy is needed.</p>
            ) : (
              <>
                <label>
                  CORS proxy
                  <input
                    type="url"
                    autoCapitalize="off"
                    spellCheck={false}
                    placeholder="https://zine-proxy.your-name.workers.dev"
                    value={s.proxyUrl}
                    onChange={(e) => patch({ proxyUrl: e.target.value })}
                  />
                  <small className="muted">
                    Browsers only let a web page read sites that allow it. Substack and most blogs don't, so the website version sends
                    those requests through a small proxy you run yourself — <code>proxy/cloudflare-worker.js</code> in the repository
                    deploys to Cloudflare's free tier in a few minutes (see the README). Use <code>{"{url}"}</code> in the address if your
                    proxy expects the target somewhere other than <code>?url=</code>.
                  </small>
                </label>
                {!s.proxyUrl.trim() && (
                  <p className="small warn">
                    Without a proxy, only sites that allow cross-origin reading (WordPress's API, some feeds) work directly. With an API
                    key, other posts are read through Claude's web fetch instead — text only, no pictures.
                  </p>
                )}
              </>
            )}
          </fieldset>

          <div className="row end">
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
            <button type="submit" className="btn primary">
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
