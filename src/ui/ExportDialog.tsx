import { useEffect, useRef, useState } from "react";
import { useStore } from "../store";
import { exportFileName, prepareBooklet } from "../booklet/build";
import type { PrintPlan } from "../booklet/impose";
import { SHEET_SIZES } from "../booklet/settings";
import { saveFile, type FileKind } from "../platform/save";
import { errorMessage, log } from "../log";
import { Icon } from "./icons";

type Ready =
  | { kind: "pdf"; bytes: Uint8Array; name: string; plan: PrintPlan; pages: number; posts: number }
  | { kind: "epub"; bytes: Uint8Array; name: string; chapters: number; pictures: number };

type Phase = { kind: "building"; step: string; done: number; total: number } | { kind: "ready"; out: Ready } | { kind: "error"; message: string };

const FORMAT_KEY = "zine-miner.exportFormat";
const FONTS_KEY = "zine-miner.epubFonts";

function size(n: number): string {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)!;
  const [format, setFormat] = useState<FileKind>(() => (localStorage.getItem(FORMAT_KEY) === "epub" ? "epub" : "pdf"));
  const [embedFonts, setEmbedFonts] = useState(() => localStorage.getItem(FONTS_KEY) !== "0");
  const [phase, setPhase] = useState<Phase>({ kind: "building", step: "", done: 0, total: 0 });
  const [message, setMessage] = useState("");
  const seq = useRef(0);

  useEffect(() => {
    const n = ++seq.current;
    const live = () => n === seq.current;
    setMessage("");
    setPhase({ kind: "building", step: "Laying out pages…", done: 0, total: 0 });
    void (async () => {
      try {
        let out: Ready;
        if (format === "epub") {
          setPhase({ kind: "building", step: "Collecting posts…", done: 0, total: 0 });
          const { exportEpub } = await import("../epub/build");
          const r = await exportEpub(project, { embedFonts, onStep: (step) => live() && setPhase({ kind: "building", step, done: 0, total: 0 }) });
          out = { kind: "epub", bytes: r.bytes, name: r.fileName, chapters: r.chapters, pictures: r.pictures };
        } else {
          const prepared = await prepareBooklet(project);
          if (!prepared.postCount) throw new Error("No posts ready");
          if (!live()) return;
          setPhase({ kind: "building", step: "Writing the PDF…", done: 0, total: 0 });
          const { renderPdf } = await import("../booklet/pdf");
          const r = await renderPdf(prepared.booklet, {
            settings: prepared.settings,
            title: prepared.title,
            images: prepared.images,
            onProgress: (done, total) => live() && setPhase({ kind: "building", step: "Writing the PDF…", done, total }),
          });
          out = {
            kind: "pdf",
            bytes: r.bytes,
            name: exportFileName(prepared.title, "pdf"),
            plan: r.plan,
            pages: prepared.booklet.pages.length,
            posts: prepared.postCount,
          };
        }
        if (!live()) return;
        log.info("export", `${out.name}: ${size(out.bytes.length)}`);
        setPhase({ kind: "ready", out });
      } catch (e) {
        if (!live()) return;
        log.error("export", errorMessage(e));
        setPhase({ kind: "error", message: errorMessage(e) });
      }
    })();
  }, [project, format, embedFonts]);

  const choose = (f: FileKind) => {
    setFormat(f);
    localStorage.setItem(FORMAT_KEY, f);
  };
  const toggleFonts = (on: boolean) => {
    setEmbedFonts(on);
    localStorage.setItem(FONTS_KEY, on ? "1" : "0");
  };

  const save = async () => {
    if (phase.kind !== "ready") return;
    try {
      const r = await saveFile(phase.out.bytes, phase.out.name, phase.out.kind);
      setMessage(r.message);
    } catch (e) {
      setMessage(errorMessage(e));
    }
  };

  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Export" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Export</h2>
          <div className="segmented small" role="radiogroup" aria-label="Format">
            {(["pdf", "epub"] as FileKind[]).map((f) => (
              <button key={f} role="radio" aria-checked={format === f} className={format === f ? "on" : ""} onClick={() => choose(f)}>
                {f.toUpperCase()}
              </button>
            ))}
          </div>
          <span className="spacer" />
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon.close />
          </button>
        </div>
        <div className="modal-body">
          {format === "epub" && (
            <label className="check">
              <input type="checkbox" checked={embedFonts} onChange={(e) => toggleFonts(e.target.checked)} />
              <span>Embed fonts</span>
            </label>
          )}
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
                <strong>{phase.out.name}</strong> · {size(phase.out.bytes.length)}
              </p>
              <dl className="facts">{phase.out.kind === "pdf" ? <PdfFacts out={phase.out} sheet={project.booklet.sheetSize} /> : <EpubFacts out={phase.out} />}</dl>
              <div className="row end">
                {message && <span className="small muted">{message}</span>}
                <button className="btn primary" onClick={() => void save()}>
                  <Icon.download /> Save {phase.out.kind.toUpperCase()}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function PdfFacts({ out, sheet }: { out: Extract<Ready, { kind: "pdf" }>; sheet: string }) {
  const p = out.plan;
  const paper = SHEET_SIZES[sheet as keyof typeof SHEET_SIZES]?.label ?? "Paper";
  return (
    <>
      <Fact label="Posts">{out.posts}</Fact>
      <Fact label="Pages">{out.pages}</Fact>
      {p.mode === "saddle" && (
        <>
          <Fact label="Paper">
            {p.paperSheets} × {paper}, {p.landscape ? "landscape" : "portrait"}
          </Fact>
          <Fact label="Duplex">Flip on {p.flipEdge} edge</Fact>
          <Fact label="Scale">{Math.round(p.scale * 100)}%</Fact>
          {p.rows * p.cols > 1 && <Fact label="Spreads per side">{p.rows * p.cols} · cut and stack</Fact>}
          {p.signatures.length > 1 && <Fact label="Signatures">{p.signatures.map((x) => x / 4).join(" / ")} sheets</Fact>}
        </>
      )}
    </>
  );
}

function EpubFacts({ out }: { out: Extract<Ready, { kind: "epub" }> }) {
  return (
    <>
      <Fact label="Posts">{out.chapters}</Fact>
      <Fact label="Pictures">{out.pictures}</Fact>
    </>
  );
}
