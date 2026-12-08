import { useEffect, useRef, useState } from "react";
import { useStore } from "../store";
import { pdfFileName, prepareBooklet } from "../booklet/build";
import type { PrintPlan } from "../booklet/impose";
import { SHEET_SIZES } from "../booklet/settings";
import { savePdf } from "../platform/save";
import { errorMessage, log } from "../log";
import { Icon } from "./icons";

type Phase =
  | { kind: "building"; step: string; done: number; total: number }
  | { kind: "ready"; bytes: Uint8Array; plan: PrintPlan; pages: number; posts: number; name: string }
  | { kind: "error"; message: string };

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)!;
  const [phase, setPhase] = useState<Phase>({ kind: "building", step: "Laying out pages…", done: 0, total: 0 });
  const [message, setMessage] = useState("");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        const prepared = await prepareBooklet(project);
        if (!prepared.postCount) throw new Error("No posts are ready yet — download some posts first.");
        setPhase({ kind: "building", step: "Writing the PDF…", done: 0, total: 0 });
        const { renderPdf } = await import("../booklet/pdf");
        const out = await renderPdf(prepared.booklet, {
          settings: prepared.settings,
          title: prepared.title,
          images: prepared.images,
          onProgress: (done, total) => setPhase({ kind: "building", step: "Writing the PDF…", done, total }),
        });
        log.info("export", `${prepared.booklet.pages.length} pages, ${(out.bytes.length / 1024 / 1024).toFixed(1)} MB`);
        setPhase({
          kind: "ready",
          bytes: out.bytes,
          plan: out.plan,
          pages: prepared.booklet.pages.length,
          posts: prepared.postCount,
          name: pdfFileName(prepared.title),
        });
      } catch (e) {
        log.error("export", errorMessage(e));
        setPhase({ kind: "error", message: errorMessage(e) });
      }
    })();
  }, [project]);

  const save = async () => {
    if (phase.kind !== "ready") return;
    try {
      const r = await savePdf(phase.bytes, phase.name);
      setMessage(r.message);
    } catch (e) {
      setMessage(`Couldn't save: ${errorMessage(e)}`);
    }
  };

  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Export PDF" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Export PDF</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon.close />
          </button>
        </div>
        <div className="modal-body">
          {phase.kind === "building" && (
            <div className="building">
              <span className="spinner" />
              <span>{phase.step}</span>
              {phase.total > 0 && (
                <progress max={phase.total} value={phase.done}>
                  {phase.done}/{phase.total}
                </progress>
              )}
            </div>
          )}
          {phase.kind === "error" && <p className="error">{phase.message}</p>}
          {phase.kind === "ready" && (
            <>
              <p>
                <strong>{phase.name}</strong> — {phase.posts} post{phase.posts === 1 ? "" : "s"}, {phase.pages} pages
                {phase.plan.mode === "saddle"
                  ? `, on ${phase.plan.paperSheets} sheet${phase.plan.paperSheets === 1 ? "" : "s"} of ${SHEET_SIZES[project.booklet.sheetSize]?.label ?? "paper"}`
                  : ""}
                . {(phase.bytes.length / 1024 / 1024).toFixed(1)} MB.
              </p>
              <h3>How to print it</h3>
              <ol className="instructions">
                {phase.plan.instructions.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ol>
              <div className="row end">
                {message && <span className="small muted">{message}</span>}
                <button className="btn primary" onClick={() => void save()}>
                  <Icon.download /> Save PDF
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
