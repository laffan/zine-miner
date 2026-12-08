/**
 * Every booklet setting, grouped the way you'd think about a printed thing:
 * the page, the type, pictures, what goes in it, and how it prints.
 */
import { useEffect, useState } from "react";
import { useStore } from "../store";
import {
  PAGE_SIZES,
  PT_PER_IN,
  PT_PER_MM,
  SHEET_SIZES,
  withDefaults,
  type BookletSettings,
  type PageSizeId,
  type SheetSizeId,
} from "../booklet/settings";
import { BUNDLED_FONTS } from "../booklet/fontList";
import { deleteFont, listFonts, putFont, type StoredFont } from "../platform/db";
import { fontkit } from "../booklet/fontkit";
import { newId } from "../platform/env";
import { errorMessage } from "../log";
import { Icon } from "./icons";

type Unit = "in" | "mm" | "pt";
const UNIT_PT: Record<Unit, number> = { in: PT_PER_IN, mm: PT_PER_MM, pt: 1 };

function Section({ title, children, open = true }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="panel-section" open={open}>
      <summary>{title}</summary>
      <div className="panel-body">{children}</div>
    </details>
  );
}

function Num({
  label,
  value,
  onChange,
  step = 0.1,
  min,
  max,
  suffix,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(+value.toFixed(3))), [value]);
  return (
    <label className="field">
      <span>{label}</span>
      <span className="num">
        <input
          type="number"
          inputMode="decimal"
          step={step}
          min={min}
          max={max}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const v = parseFloat(e.target.value);
            if (Number.isFinite(v) && (min === undefined || v >= min) && (max === undefined || v <= max)) onChange(v);
          }}
        />
        {suffix && <em>{suffix}</em>}
      </span>
    </label>
  );
}

function Length({ label, pt, unit, onChange, min = 0 }: { label: string; pt: number; unit: Unit; onChange: (pt: number) => void; min?: number }) {
  const k = UNIT_PT[unit];
  const step = unit === "in" ? 0.05 : unit === "mm" ? 1 : 1;
  return <Num label={label} value={+(pt / k).toFixed(unit === "in" ? 3 : 1)} step={step} min={min / k} suffix={unit} onChange={(v) => onChange(v * k)} />;
}

function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

function Check({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="check" title={hint}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function FontPick({ label, value, fonts, onChange, filter }: { label: string; value: string; fonts: StoredFont[]; onChange: (v: string) => void; filter?: string[] }) {
  const groups: [string, typeof BUNDLED_FONTS][] = [
    ["Serif", BUNDLED_FONTS.filter((f) => f.category === "serif")],
    ["Sans", BUNDLED_FONTS.filter((f) => f.category === "sans")],
    ["Monospace", BUNDLED_FONTS.filter((f) => f.category === "mono")],
    ["Display (one style)", BUNDLED_FONTS.filter((f) => f.category === "display")],
  ];
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {groups
          .filter(([g]) => !filter || filter.includes(g))
          .map(([g, list]) => (
            <optgroup key={g} label={g}>
              {list.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </optgroup>
          ))}
        {fonts.length > 0 && (
          <optgroup label="Your fonts">
            {fonts.map((f) => (
              <option key={f.id} value={`custom:${f.id}`}>
                {f.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}

export function StylePanel({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)!;
  const update = useStore((s) => s.updateBooklet);
  const setUi = useStore((s) => s.setUi);
  const s: BookletSettings = withDefaults(project.booklet);
  const [unit, setUnit] = useState<Unit>(() => (localStorage.getItem("zine-miner.unit") as Unit) || "in");
  const [fonts, setFonts] = useState<StoredFont[]>([]);
  useEffect(() => {
    void listFonts().then(setFonts);
  }, []);
  const set = <K extends keyof BookletSettings>(k: K) => (v: BookletSettings[K]) => update({ [k]: v } as Partial<BookletSettings>);
  const margin = (k: keyof BookletSettings["margins"]) => (v: number) => update({ margins: { ...s.margins, [k]: v } });
  const chooseUnit = (u: Unit) => {
    setUnit(u);
    localStorage.setItem("zine-miner.unit", u);
  };

  const upload = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const font = fontkit.create(bytes);
      const name = font.familyName || file.name.replace(/\.[^.]+$/, "");
      const f: StoredFont = { id: newId(), name, bytes };
      await putFont(f);
      setFonts(await listFonts());
      setUi({ notice: `Added ${name}. Pick it in any font menu.` });
    } catch (e) {
      setUi({ notice: `That file couldn't be read as a font (${errorMessage(e)}). Use a .ttf or .otf file.` });
    }
  };

  const pageOptions: [PageSizeId, string][] = [
    ...(Object.entries(PAGE_SIZES) as [PageSizeId, { label: string }][]).map(([k, v]) => [k, v.label] as [PageSizeId, string]),
    ["custom", "Custom size"],
  ];
  const sheetOptions = (Object.entries(SHEET_SIZES) as [SheetSizeId, { label: string }][]).map(([k, v]) => [k, v.label] as [SheetSizeId, string]);

  return (
    <aside className="style-panel" aria-label="Booklet style">
      <div className="panel-head">
        <strong>Booklet</strong>
        <span className="spacer" />
        <div className="segmented small" role="group" aria-label="Units">
          {(["in", "mm", "pt"] as Unit[]).map((u) => (
            <button key={u} className={unit === u ? "on" : ""} onClick={() => chooseUnit(u)}>
              {u}
            </button>
          ))}
        </div>
        <button className="icon-btn" aria-label="Close style panel" onClick={onClose}>
          <Icon.close />
        </button>
      </div>
      <div className="panel-scroll">
        <Section title="Cover">
          <Check label="Cover page" checked={s.cover} onChange={set("cover")} />
          <label className="field wide">
            <span>Title</span>
            <input value={s.title} placeholder={project.name} onChange={(e) => update({ title: e.target.value })} />
          </label>
          <label className="field wide">
            <span>Subtitle</span>
            <input value={s.subtitle} onChange={(e) => update({ subtitle: e.target.value })} />
          </label>
        </Section>

        <Section title="Page">
          <Pick label="Size" value={s.pageSize} options={pageOptions} onChange={set("pageSize")} />
          {s.pageSize === "custom" && (
            <div className="pair">
              <Length label="Width" pt={s.customWidth} unit={unit} min={72} onChange={set("customWidth")} />
              <Length label="Height" pt={s.customHeight} unit={unit} min={72} onChange={set("customHeight")} />
            </div>
          )}
          <div className="pair">
            <Length label="Top" pt={s.margins.top} unit={unit} onChange={margin("top")} />
            <Length label="Bottom" pt={s.margins.bottom} unit={unit} onChange={margin("bottom")} />
          </div>
          <div className="pair">
            <Length label="Inside" pt={s.margins.inner} unit={unit} onChange={margin("inner")} />
            <Length label="Outside" pt={s.margins.outer} unit={unit} onChange={margin("outer")} />
          </div>
          <Pick label="Page numbers" value={s.pageNumbers} options={[["outer", "Outside corner"], ["center", "Centered"], ["none", "None"]]} onChange={set("pageNumbers")} />
          <Check label="Running heads" checked={s.runningHeads} onChange={set("runningHeads")} hint="Booklet title on left pages, post title on right pages" />
        </Section>

        <Section title="Type">
          <FontPick label="Body" value={s.bodyFont} fonts={fonts} onChange={set("bodyFont")} />
          <FontPick label="Headings" value={s.headingFont} fonts={fonts} onChange={set("headingFont")} />
          <FontPick label="Code" value={s.monoFont} fonts={fonts} onChange={set("monoFont")} filter={["Monospace"]} />
          <div className="pair">
            <Num label="Size" value={s.fontSize} step={0.5} min={5} max={36} suffix="pt" onChange={set("fontSize")} />
            <Num label="Line height" value={s.lineHeight} step={0.05} min={1} max={3} suffix="×" onChange={set("lineHeight")} />
          </div>
          <div className="pair">
            <Num label="Paragraph space" value={s.paragraphSpacing} step={0.1} min={0} max={3} suffix="lines" onChange={set("paragraphSpacing")} />
            <Num label="First-line indent" value={s.indent} step={0.5} min={0} max={6} suffix="em" onChange={set("indent")} />
          </div>
          <Pick label="Alignment" value={s.textAlign} options={[["justify", "Justified"], ["left", "Ragged right"]]} onChange={set("textAlign")} />
          <Check label="Hyphenate (English)" checked={s.hyphenate} onChange={set("hyphenate")} />
          <div className="pair">
            <Num label="Post titles" value={s.titleScale} step={0.1} min={1} max={5} suffix="×" onChange={set("titleScale")} />
            <Num label="Headings" value={s.headingScale} step={0.05} min={1} max={3} suffix="×" onChange={set("headingScale")} />
          </div>
          <label className="field">
            <span>Ink</span>
            <input type="color" value={s.inkColor} onChange={(e) => update({ inkColor: e.target.value })} />
          </label>
          <label className="btn small file-btn">
            Add a font file…
            <input
              type="file"
              accept=".ttf,.otf,font/ttf,font/otf"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
                e.target.value = "";
              }}
            />
          </label>
          {fonts.length > 0 && (
            <ul className="font-list small">
              {fonts.map((f) => (
                <li key={f.id}>
                  {f.name}
                  <button
                    className="link danger"
                    onClick={async () => {
                      await deleteFont(f.id);
                      setFonts(await listFonts());
                    }}
                  >
                    remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Pictures">
          <Pick label="Pictures" value={s.images} options={[["full", "Column width"], ["half", "Half width"], ["none", "Leave out"]]} onChange={set("images")} />
          <Num label="Tallest picture" value={Math.round(s.imageMaxHeight * 100)} step={5} min={15} max={100} suffix="% of page" onChange={(v) => update({ imageMaxHeight: v / 100 })} />
          <Check label="Captions" checked={s.captions} onChange={set("captions")} />
          <Check label="Black and white" checked={s.grayscaleImages} onChange={set("grayscaleImages")} />
        </Section>

        <Section title="Contents">
          <Check label="Table of contents" checked={s.contents} onChange={set("contents")} />
          <Check label="Bylines (author, date)" checked={s.bylines} onChange={set("bylines")} />
          <Check label="A title page for each source" checked={s.sourceDividers} onChange={set("sourceDividers")} />
          <Pick
            label="Each post starts"
            value={s.postStart}
            options={[
              ["newPage", "On a new page"],
              ["recto", "On a right-hand page"],
              ["continue", "Straight after the last"],
            ]}
            onChange={set("postStart")}
          />
        </Section>

        <Section title="Printing">
          <Pick
            label="Layout"
            value={s.imposition}
            options={[
              ["saddle", "Saddle stitch (fold and staple)"],
              ["none", "Pages in reading order"],
            ]}
            onChange={set("imposition")}
          />
          {s.imposition === "saddle" && (
            <>
              <Pick label="Paper" value={s.sheetSize} options={sheetOptions} onChange={set("sheetSize")} />
              <Num
                label="Pages per signature"
                value={s.pagesPerSignature}
                step={4}
                min={0}
                max={200}
                suffix={s.pagesPerSignature ? "" : "all"}
                onChange={(v) => update({ pagesPerSignature: Math.max(0, Math.round(v / 4) * 4) })}
              />
              <Check label="Several spreads per sheet when they fit" checked={s.fillSheet} onChange={set("fillSheet")} />
              <Check label="Fold marks" checked={s.foldMarks} onChange={set("foldMarks")} />
              <Check label="Crop marks" checked={s.cropMarks} onChange={set("cropMarks")} />
            </>
          )}
        </Section>
      </div>
    </aside>
  );
}
