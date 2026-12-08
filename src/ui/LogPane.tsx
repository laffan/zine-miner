import { useEffect, useRef, useState } from "react";
import { clearLog, logText, subscribeLog } from "../log";
import type { LogEntry } from "../types";
import { useStore } from "../store";
import { Icon } from "./icons";

export function LogPane() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const setUi = useStore((s) => s.setUi);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => subscribeLog(setEntries), []);
  useEffect(() => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  }, [entries]);
  return (
    <section className="logpane" aria-label="Activity log">
      <div className="logpane-bar">
        <strong>Activity</strong>
        <span className="muted">{entries.length} entries</span>
        <span className="spacer" />
        <button className="btn small" onClick={() => void navigator.clipboard?.writeText(logText())}>
          Copy
        </button>
        <button className="btn small" onClick={clearLog}>
          Clear
        </button>
        <button className="icon-btn" aria-label="Close log" onClick={() => setUi({ logOpen: false })}>
          <Icon.close />
        </button>
      </div>
      <div className="logpane-list" ref={box}>
        {entries.length === 0 && <div className="muted pad">Nothing yet. Agent turns, fetches and errors show up here.</div>}
        {entries.map((e) => (
          <div key={e.id} className={`log-line ${e.level}`}>
            <time>{new Date(e.at).toLocaleTimeString()}</time>
            <span className="scope">{e.scope}</span>
            <span className="msg">{e.message}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
