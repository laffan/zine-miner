import { useStore } from "../store";
import { Icon } from "./icons";

export function ProjectDrawer() {
  const open = useStore((s) => s.drawerOpen);
  const projects = useStore((s) => s.projects);
  const current = useStore((s) => s.project);
  const setUi = useStore((s) => s.setUi);
  const openProject = useStore((s) => s.openProject);
  const createProject = useStore((s) => s.createProject);
  const deleteProject = useStore((s) => s.deleteProject);

  return (
    <>
      <div className={`drawer-scrim ${open ? "show" : ""}`} onClick={() => setUi({ drawerOpen: false })} />
      <aside className={`drawer ${open ? "open" : ""}`} aria-hidden={!open} aria-label="Projects">
        <div className="drawer-head">
          <h2>Projects</h2>
          <button className="icon-btn" aria-label="Close" onClick={() => setUi({ drawerOpen: false })}>
            <Icon.close />
          </button>
        </div>
        <button className="btn primary block" onClick={() => void createProject("Untitled zine")}>
          <Icon.plus /> New project
        </button>
        <ul className="project-list">
          {projects.map((p) => {
            const posts = Object.values(p.posts);
            const ready = posts.filter((x) => x.status === "ready").length;
            return (
              <li key={p.id} className={p.id === current?.id ? "current" : ""}>
                <button className="project-open" onClick={() => openProject(p.id)}>
                  <span className="name">{p.name}</span>
                  <span className="meta">
                    {p.sources.length} source{p.sources.length === 1 ? "" : "s"} · {ready}/{posts.length} posts · {new Date(p.updatedAt).toLocaleDateString()}
                  </span>
                </button>
                <button
                  className="icon-btn danger"
                  aria-label={`Delete ${p.name}`}
                  title="Delete project"
                  onClick={() => {
                    if (confirm(`Delete “${p.name}” and everything collected for it? This can't be undone.`)) void deleteProject(p.id);
                  }}
                >
                  <Icon.close />
                </button>
              </li>
            );
          })}
        </ul>
        <p className="drawer-foot muted">Projects are stored on this device only.</p>
      </aside>
    </>
  );
}
