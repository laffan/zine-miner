import { Component, useEffect, useState, type ReactNode } from "react";
import { useStore } from "../store";
import { TopBar } from "./TopBar";
import { Sidebar } from "./Sidebar";
import { PostView } from "./PostView";
import { BookletView } from "./BookletView";
import { ProjectDrawer } from "./ProjectDrawer";
import { SettingsModal } from "./SettingsModal";
import { ExportDialog } from "./ExportDialog";
import { LogPane } from "./LogPane";
import { Toast } from "./Toast";

let started = false;

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="crash">
          <h2>Something went wrong in this view.</h2>
          <pre>{this.state.error.message}</pre>
          <button className="btn" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const project = useStore((s) => s.project);
  const mainView = useStore((s) => s.mainView);
  const logOpen = useStore((s) => s.logOpen);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const [exportOpen, setExportOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    if (started) return;
    started = true;
    void useStore.getState().init();
  }, []);

  // On a narrow screen the source list is an overlay; picking a post closes it.
  const selectedPostId = useStore((s) => s.selectedPostId);
  useEffect(() => setSidebarOpen(false), [selectedPostId, mainView]);

  if (!project) return <div className="splash">Zine Miner</div>;

  return (
    <div className={`app ${sidebarOpen ? "sidebar-open" : ""}`}>
      <TopBar onExport={() => setExportOpen(true)} onToggleSidebar={() => setSidebarOpen((o) => !o)} />
      <div className="workspace">
        <Sidebar />
        <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} />
        <main className="main">
          <Boundary key={mainView}>{mainView === "booklet" ? <BookletView /> : <PostView />}</Boundary>
        </main>
      </div>
      {logOpen && <LogPane />}
      <ProjectDrawer />
      {settingsOpen && <SettingsModal />}
      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
      <Toast />
    </div>
  );
}
