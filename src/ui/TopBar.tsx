import { useEffect, useState } from "react";
import { useStore } from "../store";
import { Icon } from "./icons";

type ViewKey = "html" | "split" | "markdown" | "booklet";

const VIEWS: { key: ViewKey; label: string; short: string }[] = [
  { key: "html", label: "HTML", short: "HTML" },
  { key: "split", label: "Side by side", short: "Both" },
  { key: "markdown", label: "Markdown", short: "MD" },
  { key: "booklet", label: "Booklet", short: "Booklet" },
];

export function TopBar({ onExport, onToggleSidebar }: { onExport: () => void; onToggleSidebar: () => void }) {
  const project = useStore((s) => s.project)!;
  const mainView = useStore((s) => s.mainView);
  const postView = useStore((s) => s.postView);
  const setUi = useStore((s) => s.setUi);
  const rename = useStore((s) => s.renameProject);
  const logOpen = useStore((s) => s.logOpen);
  const running = useStore((s) => Object.keys(s.jobs).length);
  const [name, setName] = useState(project.name);
  useEffect(() => setName(project.name), [project.id, project.name]);

  const current: ViewKey = mainView === "booklet" ? "booklet" : postView;
  const choose = (k: ViewKey) => {
    if (k === "booklet") setUi({ mainView: "booklet" });
    else setUi({ mainView: "post", postView: k });
  };

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className="icon-btn" title="Projects" aria-label="Projects" onClick={() => setUi({ drawerOpen: true })}>
          <Icon.menu />
        </button>
        <button className="icon-btn only-narrow" title="Sources and posts" aria-label="Sources and posts" onClick={onToggleSidebar}>
          <Icon.list />
        </button>
        <input
          className="project-name"
          value={name}
          aria-label="Project name"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== project.name && rename(name.trim())}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
      </div>
      <nav className="segmented" aria-label="View">
        {VIEWS.map((v) => (
          <button key={v.key} className={current === v.key ? "on" : ""} onClick={() => choose(v.key)} aria-pressed={current === v.key}>
            <span className="wide-label">{v.label}</span>
            <span className="narrow-label">{v.short}</span>
          </button>
        ))}
      </nav>
      <div className="topbar-right">
        <button
          className={`icon-btn ${logOpen ? "on" : ""} ${running ? "busy" : ""}`}
          title="Activity"
          aria-label="Activity log"
          onClick={() => setUi({ logOpen: !logOpen })}
        >
          <Icon.activity />
        </button>
        <button className="icon-btn" title="Settings" aria-label="Settings" onClick={() => setUi({ settingsOpen: true })}>
          <Icon.gear />
        </button>
        <button className="btn primary" onClick={onExport}>
          <Icon.download /> Export
        </button>
      </div>
    </header>
  );
}
