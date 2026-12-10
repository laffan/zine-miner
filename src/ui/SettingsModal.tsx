import { useState } from "react";
import { useStore } from "../store";
import { MODELS, PROVIDERS, type AppSettings, type Effort, type Provider } from "../platform/appSettings";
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
  const provider = PROVIDERS.find((p) => p.id === s.provider)!;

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
            save({ ...s, keys: { anthropic: s.keys.anthropic.trim(), openai: s.keys.openai.trim() }, proxyUrl: s.proxyUrl.trim() });
            close();
          }}
        >
          <fieldset>
            <legend>AI</legend>
            <div className="segmented" role="radiogroup" aria-label="Provider">
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={s.provider === p.id}
                  className={s.provider === p.id ? "on" : ""}
                  onClick={() => patch({ provider: p.id as Provider })}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <label>
              {provider.label} API key
              <span className="row">
                <input
                  type={show ? "text" : "password"}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder={provider.keyPlaceholder}
                  value={s.keys[s.provider]}
                  onChange={(e) => patch({ keys: { ...s.keys, [s.provider]: e.target.value } })}
                />
                <button type="button" className="btn small" onClick={() => setShow((v) => !v)}>
                  {show ? "Hide" : "Show"}
                </button>
              </span>
            </label>
            <label>
              Model
              <select value={s.models[s.provider]} onChange={(e) => patch({ models: { ...s.models, [s.provider]: e.target.value } })}>
                {MODELS[s.provider].map((m) => (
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
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </label>
              <label>
                Max turns
                <input type="number" min={3} max={100} value={s.maxTurns} onChange={(e) => patch({ maxTurns: Math.max(3, Math.min(100, Number(e.target.value) || 30)) })} />
              </label>
            </div>
          </fieldset>

          {!isTauri && (
            <fieldset>
              <legend>Network</legend>
              <label>
                CORS proxy
                <input
                  type="url"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder="https://"
                  value={s.proxyUrl}
                  onChange={(e) => patch({ proxyUrl: e.target.value })}
                />
              </label>
            </fieldset>
          )}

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
