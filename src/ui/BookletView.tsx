import { useEffect, useRef, useState } from "react";
import { useStore } from "../store";
import { prepareBooklet, type PreparedBooklet } from "../booklet/build";
import { planPrint } from "../booklet/impose";
import { SHEET_SIZES } from "../booklet/settings";
import { errorMessage } from "../log";
import { BookletPreview } from "./BookletPreview";
import { StylePanel } from "./StylePanel";

export function BookletView() {
  const project = useStore((s) => s.project)!;
  const versions = useStore((s) => s.contentVersion);
  const selectPost = useStore((s) => s.selectPost);
  const [prepared, setPrepared] = useState<PreparedBooklet | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [zoomMode, setZoomMode] = useState<"fit" | number>(() => {
    const z = Number(localStorage.getItem("zine-miner.zoom"));
    return z > 0 ? z : "fit";
  });
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth > 900);
  const [width, setWidth] = useState(800);
  const scroller = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    const n = ++seq.current;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const p = await prepareBooklet(project);
        if (n !== seq.current) return;
        setPrepared(p);
        setError("");
      } catch (e) {
        if (n === seq.current) setError(errorMessage(e));
      } finally {
        if (n === seq.current) setBusy(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [project, versions]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const b = prepared?.booklet;
  const fitZoom = b ? Math.max(0.2, Math.min(3, (width - 48) / (b.width * 2))) : 1;
  const zoom = zoomMode === "fit" ? fitZoom : zoomMode;
  const setZoom = (z: "fit" | number) => {
    setZoomMode(z);
    localStorage.setItem("zine-miner.zoom", z === "fit" ? "" : String(z));
  };
  const plan = prepared && b ? planPrint(b.pages.length, b.width, b.height, prepared.settings) : null;

  return (
    <div className={`booklet-view ${panelOpen ? "panel-open" : ""}`}>
      <div className="preview-col">
        <div className="preview-bar">
          {prepared && b ? (
            <span className="small">
              {prepared.postCount} post{prepared.postCount === 1 ? "" : "s"} · {b.pages.length} pages
              {plan && plan.mode === "saddle"
                ? ` · ${plan.paperSheets} sheet${plan.paperSheets === 1 ? "" : "s"} of ${SHEET_SIZES[prepared.settings.sheetSize].label}, both sides`
                : ""}
            </span>
          ) : (
            <span className="small muted">Laying out…</span>
          )}
          {busy && prepared && <span className="spinner" aria-label="Updating" />}
          <span className="spacer" />
          <div className="zoom">
            <button className="btn small" aria-label="Zoom out" onClick={() => setZoom(Math.max(0.25, +(zoom / 1.2).toFixed(2)))}>
              −
            </button>
            <button className={`btn small ${zoomMode === "fit" ? "on" : ""}`} onClick={() => setZoom("fit")}>
              Fit
            </button>
            <button className="btn small" aria-label="Zoom in" onClick={() => setZoom(Math.min(4, +(zoom * 1.2).toFixed(2)))}>
              +
            </button>
          </div>
          <button className={`btn small ${panelOpen ? "on" : ""}`} onClick={() => setPanelOpen((o) => !o)}>
            Style
          </button>
        </div>
        <div className="preview-scroll" ref={scroller}>
          {error && <p className="error pad">Couldn't lay out the booklet: {error}</p>}
          {prepared && b && prepared.postCount === 0 && (
            <p className="muted pad">No posts are ready yet. Once posts are downloaded they appear here, in the order of the list.</p>
          )}
          {prepared && b && (
            <BookletPreview
              booklet={b}
              images={prepared.images}
              zoom={zoom}
              grayscale={prepared.settings.grayscaleImages}
              onOpenPost={(id) => selectPost(id)}
            />
          )}
        </div>
      </div>
      {panelOpen && <StylePanel onClose={() => setPanelOpen(false)} />}
    </div>
  );
}
