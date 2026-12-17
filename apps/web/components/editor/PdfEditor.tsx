"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { openPdf, PdfPasswordError } from "@/lib/pdfRender";
import SignaturePad, { SignatureResult } from "./SignaturePad";

/**
 * In-browser PDF editor for Edit / Annotate / Sign / Fill Form / Redact.
 *
 * Pages are drawn with pdf.js; everything the person adds lives in React
 * state as "items" positioned in NORMALISED page coordinates (0..1, origin
 * top-left, as the page is displayed). That's exactly the contract
 * apps/api/services/engines/pdf_editor_engine.py reads, which burns the
 * items into the real PDF — so nothing here needs to know about PDF
 * MediaBoxes or page rotation, and what you see is where it lands.
 */

export const EDITOR_TOOLS = ["pdf_edit", "pdf_annotate", "pdf_sign", "pdf_fill_form", "pdf_redact"] as const;
export type EditorToolName = (typeof EDITOR_TOOLS)[number];
export const isEditorTool = (t: string): t is EditorToolName => (EDITOR_TOOLS as readonly string[]).includes(t);

type Mode =
  | "select" | "text" | "edittext" | "whiteout" | "rect" | "ellipse" | "line" | "arrow"
  | "ink" | "highlight" | "redact" | "image" | "signature";

type FontFamily = "sans" | "serif" | "mono";

interface Base {
  id: string;
  page: number;
}
interface BoxItem extends Base {
  type: "rect" | "ellipse" | "highlight" | "whiteout" | "redact" | "image" | "text";
  x: number;
  y: number;
  w: number;
  h: number;
  color?: string;
  fill?: string | null;
  stroke_width?: number;
  opacity?: number;
  // text
  text?: string;
  size?: number;
  font?: FontFamily;
  bold?: boolean;
  italic?: boolean;
  // image
  data?: string;
}
interface LineItem extends Base {
  type: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  stroke_width: number;
  arrow?: boolean;
}
interface InkItem extends Base {
  type: "ink";
  points: [number, number][];
  color: string;
  stroke_width: number;
}
type Item = BoxItem | LineItem | InkItem;
type StylePatch = { color?: string; font?: FontFamily; size?: number; bold?: boolean; italic?: boolean; stroke_width?: number };

interface PageGeom {
  /** Page size as displayed, in PDF points. */
  wPts: number;
  hPts: number;
}

interface FieldWidget {
  name: string;
  type: "text" | "checkbox" | "radiobutton" | "combobox" | "listbox";
  page: number;
  /** normalised box */
  x: number;
  y: number;
  w: number;
  h: number;
  exportValue?: string;
  options?: { value: string; label: string }[];
  multiline?: boolean;
  /** Value already saved in the PDF. */
  initial?: string;
}

interface TextRun {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
  baseline: number; // normalised y of baseline
  sizePts: number;
  font: FontFamily;
  bold: boolean;
  italic: boolean;
}

type FieldValue = string | boolean;

export interface EditorPayload {
  items?: Record<string, unknown>[];
  fields?: Record<string, FieldValue>;
  flatten_form?: boolean;
  redact?: { boxes: Record<string, unknown>[]; terms: string[] };
}

const COLORS = ["#111111", "#e53935", "#1e40af", "#15803d", "#f59e0b", "#ffffff"];
const HIGHLIGHTS = ["#ffe14d", "#7ee787", "#7dd3fc", "#f9a8d4"];
const FONT_CSS: Record<FontFamily, string> = {
  sans: "Helvetica, Arial, sans-serif",
  serif: "'Times New Roman', Times, serif",
  mono: "'Courier New', Courier, monospace",
};
const MAX_PAGES = 60;

const MODES: Record<EditorToolName, { mode: Mode; label: string; hint: string }[]> = {
  pdf_edit: [
    { mode: "select", label: "Select", hint: "Click something you added to move, resize or delete it." },
    { mode: "edittext", label: "Edit text", hint: "Click any existing text on the page to change it." },
    { mode: "text", label: "Add text", hint: "Click where the new text should go, then type." },
    { mode: "whiteout", label: "Whiteout", hint: "Drag over anything you want to hide with white." },
    { mode: "image", label: "Image", hint: "Choose an image — it's placed on the current page." },
    { mode: "signature", label: "Signature", hint: "Draw, type or upload a signature." },
    { mode: "rect", label: "Box", hint: "Drag to draw a box." },
    { mode: "line", label: "Line", hint: "Drag to draw a line." },
    { mode: "ink", label: "Draw", hint: "Draw freehand." },
  ],
  pdf_annotate: [
    { mode: "select", label: "Select", hint: "Click an annotation to move, resize or delete it." },
    { mode: "highlight", label: "Highlight", hint: "Drag over the text you want to highlight." },
    { mode: "text", label: "Note", hint: "Click where the note should go, then type." },
    { mode: "rect", label: "Box", hint: "Drag to draw a box around something." },
    { mode: "ellipse", label: "Circle", hint: "Drag to circle something." },
    { mode: "arrow", label: "Arrow", hint: "Drag from the tail to the tip." },
    { mode: "ink", label: "Draw", hint: "Draw freehand." },
  ],
  pdf_sign: [
    { mode: "signature", label: "Signature", hint: "Draw, type or upload your signature, then drag it into place." },
    { mode: "select", label: "Select", hint: "Move or resize your signature by dragging it." },
    { mode: "text", label: "Text", hint: "Click to add your name or initials." },
  ],
  pdf_fill_form: [
    { mode: "select", label: "Fill fields", hint: "Type into the highlighted form fields." },
    { mode: "text", label: "Add text", hint: "No field? Click anywhere to type on the page." },
    { mode: "signature", label: "Signature", hint: "Add a signature to the form." },
  ],
  pdf_redact: [
    { mode: "redact", label: "Mark area", hint: "Drag over anything that must be permanently removed." },
    { mode: "select", label: "Select", hint: "Click a marked area to move, resize or remove it." },
  ],
};

let idCounter = 0;
const newId = () => `i${Date.now().toString(36)}${(idCounter++).toString(36)}`;
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

interface Props {
  tool: EditorToolName;
  file: File;
  /** Previously-saved payload (when coming back from the result screen). */
  initial?: EditorPayload;
  onChange: (payload: EditorPayload) => void;
}

export default function PdfEditor({ tool, file, initial, onChange }: Props) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [geoms, setGeoms] = useState<PageGeom[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(MODES[tool][0].mode);
  const [items, setItems] = useState<Item[]>(() => hydrate(initial));
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [color, setColor] = useState(tool === "pdf_annotate" ? "#e53935" : "#111111");
  const [hlColor, setHlColor] = useState(HIGHLIGHTS[0]);
  const [fontSize, setFontSize] = useState(12);
  const [font, setFont] = useState<FontFamily>("sans");
  const [stroke, setStroke] = useState(2);
  const [fields, setFields] = useState<FieldWidget[]>([]);
  const [fieldValues, setFieldValues] = useState<Record<string, FieldValue>>(() => initial?.fields ?? {});
  const [touched, setTouched] = useState<Set<string>>(() => new Set(Object.keys(initial?.fields ?? {})));
  const [flatten, setFlatten] = useState(!!initial?.flatten_form);
  const [terms, setTerms] = useState((initial?.redact?.terms ?? []).join(", "));
  const [sigOpen, setSigOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [width, setWidth] = useState(0);
  const history = useRef<Item[][]>([]);
  const future = useRef<Item[][]>([]);
  const [hist, setHist] = useState({ undo: 0, redo: 0 });
  const syncHist = useCallback(() => setHist({ undo: history.current.length, redo: future.current.length }), []);
  const wrapRef = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);

  /* ---------- load the PDF ---------- */
  useEffect(() => {
    let cancelled = false;
    file
      .arrayBuffer()
      .then((buf) => openPdf(buf))
      .then(async (d) => {
        const n = Math.min(d.numPages, MAX_PAGES);
        const g: PageGeom[] = [];
        for (let i = 1; i <= n; i++) {
          const p = await d.getPage(i);
          const vp = p.getViewport({ scale: 1 });
          g.push({ wPts: vp.width, hPts: vp.height });
        }
        let widgets: FieldWidget[] = [];
        if (tool === "pdf_fill_form") widgets = await loadFields(d);
        if (cancelled) return;
        setDoc(d);
        setGeoms(g);
        setFields(widgets);
        setFieldValues((prev) => ({ ...initialFieldValues(widgets), ...prev }));
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(
          err instanceof PdfPasswordError
            ? "This PDF is password-protected. Remove the password first with the Remove PDF Password tool."
            : "Couldn't open this PDF in the editor."
        );
      });
    return () => {
      cancelled = true;
    };
  }, [file, tool]);

  /* ---------- width ---------- */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.min(el.clientWidth - 2, 900)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ---------- history ---------- */
  const commit = useCallback((next: Item[] | ((prev: Item[]) => Item[])) => {
    setItems((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      history.current.push(prev);
      if (history.current.length > 100) history.current.shift();
      future.current = [];
      return value;
    });
    // Runs after the updater above has queued; refs are already updated.
    queueMicrotask(syncHist);
  }, [syncHist]);
  const undo = useCallback(() => {
    const prev = history.current.pop();
    if (!prev) return;
    setItems((cur) => {
      future.current.push(cur);
      return prev;
    });
    setSelected(null);
    setEditing(null);
    queueMicrotask(syncHist);
  }, [syncHist]);
  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    setItems((cur) => {
      history.current.push(cur);
      return next;
    });
    queueMicrotask(syncHist);
  }, [syncHist]);
  const remove = useCallback((id: string) => {
    commit((prev) => prev.filter((i) => i.id !== id));
    setSelected(null);
    setEditing(null);
  }, [commit]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement)?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !typing) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.key === "Delete" || e.key === "Backspace") && selected && !editing && !typing) {
        e.preventDefault();
        remove(selected);
      } else if (e.key === "Escape") {
        setEditing(null);
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, editing, undo, redo, remove]);

  /* ---------- payload to the workspace ---------- */
  const payload = useMemo<EditorPayload>(() => {
    const out = items
      .filter((i) => i.type !== "redact")
      .filter((i) => !(i.type === "text" && !(i as BoxItem).text?.trim()))
      .map(toWire);
    const p: EditorPayload = { items: out };
    if (tool === "pdf_fill_form") {
      const f: Record<string, FieldValue> = {};
      touched.forEach((k) => {
        if (k in fieldValues) f[k] = fieldValues[k];
      });
      p.fields = f;
      p.flatten_form = flatten;
    }
    if (tool === "pdf_redact") {
      p.redact = {
        boxes: items.filter((i) => i.type === "redact").map(toWire),
        terms: terms.split(/[,\n]/).map((t) => t.trim()).filter(Boolean),
      };
      delete p.items;
    }
    return p;
  }, [items, tool, fieldValues, touched, flatten, terms]);

  useEffect(() => {
    onChange(payload);
    // onChange is a fresh closure each parent render; the payload is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload]);

  /* ---------- adding things ---------- */
  const update = useCallback((id: string, patch: Partial<Item>, record = false) => {
    const fn = (prev: Item[]) => prev.map((i) => (i.id === id ? ({ ...i, ...patch } as Item) : i));
    if (record) commit(fn);
    else setItems(fn);
  }, [commit]);

  const placeImage = (dataUrl: string, aspect: number, isSignature: boolean) => {
    const page = currentPage;
    const g = geoms[page - 1];
    if (!g) return;
    const w = isSignature ? 0.28 : 0.4;
    const h = (w * g.wPts) / aspect / g.hPts;
    const it: BoxItem = {
      id: newId(), page, type: "image", data: dataUrl,
      x: isSignature ? 0.58 : 0.3, y: isSignature ? clamp(0.82 - h, 0, 1 - h) : clamp(0.35, 0, 1 - h), w, h,
    };
    commit((prev) => [...prev, it]);
    setSelected(it.id);
    setMode("select");
    revealItem(it.id);
  };

  const chooseMode = (m: Mode) => {
    setEditing(null);
    if (m === "signature") {
      setSigOpen(true);
      return;
    }
    if (m === "image") {
      imageInput.current?.click();
      return;
    }
    setMode(m);
    if (m !== "select") setSelected(null);
  };

  const addDate = () => {
    const g = geoms[currentPage - 1];
    if (!g) return;
    const text = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    const it: BoxItem = { id: newId(), page: currentPage, type: "text", text, x: 0.58, y: 0.9, w: 0.3, h: (fontSize * 1.2) / g.hPts, size: fontSize, font, color };
    commit((prev) => [...prev, it]);
    setSelected(it.id);
    setMode("select");
    revealItem(it.id);
  };

  const selectedItem = items.find((i) => i.id === selected) ?? null;
  const applyStyle = (patch: StylePatch) => {
    if (selectedItem) update(selectedItem.id, patch as Partial<Item>, true);
  };

  /* ---------- render ---------- */
  if (loadError) return <div className="alert alert--error">{loadError}</div>;

  const modeDefs = MODES[tool];
  const hint = modeDefs.find((m) => m.mode === mode)?.hint;
  const showTextStyle = mode === "text" || mode === "edittext" || selectedItem?.type === "text";
  const showColor = ["text", "edittext", "rect", "ellipse", "line", "arrow", "ink"].includes(mode) ||
    (selectedItem && ["text", "rect", "ellipse", "line", "ink"].includes(selectedItem.type));
  const showHighlight = mode === "highlight" || selectedItem?.type === "highlight";
  const showStroke = ["rect", "ellipse", "line", "arrow", "ink"].includes(mode) ||
    (selectedItem && ["rect", "ellipse", "line", "ink"].includes(selectedItem.type));
  const redactCount = items.filter((i) => i.type === "redact").length;
  const pageCount = doc?.numPages ?? 0;

  return (
    <div className="editor" ref={wrapRef}>
      <div className="editor__bar">
        <div className="editor__modes" role="toolbar" aria-label="Editing tools">
          {modeDefs.map((m) => (
            <button
              key={m.mode}
              className={`editor__mode${mode === m.mode && m.mode !== "signature" && m.mode !== "image" ? " is-on" : ""}`}
              aria-pressed={mode === m.mode}
              onClick={() => chooseMode(m.mode)}
            >
              <ModeIcon mode={m.mode} />
              <span>{m.label}</span>
            </button>
          ))}
          {tool === "pdf_sign" && (
            <button className="editor__mode" onClick={addDate}>
              <ModeIcon mode="text" />
              <span>Date</span>
            </button>
          )}
          <span className="editor__spacer" />
          <button className="editor__mode" onClick={undo} disabled={!hist.undo} aria-label="Undo" title="Undo (Ctrl+Z)">
            ↶
          </button>
          <button className="editor__mode" onClick={redo} disabled={!hist.redo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)">
            ↷
          </button>
        </div>

        {(showColor || showHighlight || showTextStyle || showStroke || selectedItem) && (
          <div className="editor__props">
            {showColor && (
              <div className="editor__swatches" aria-label="Colour">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    aria-label={`Colour ${c}`}
                    className={`swatch${(selectedItem && "color" in selectedItem ? selectedItem.color : color) === c ? " is-on" : ""}`}
                    style={{ background: c }}
                    onClick={() => {
                      setColor(c);
                      applyStyle({ color: c });
                    }}
                  />
                ))}
              </div>
            )}
            {showHighlight && (
              <div className="editor__swatches" aria-label="Highlight colour">
                {HIGHLIGHTS.map((c) => (
                  <button
                    key={c}
                    aria-label={`Highlight ${c}`}
                    className={`swatch${(selectedItem?.type === "highlight" ? (selectedItem as BoxItem).color : hlColor) === c ? " is-on" : ""}`}
                    style={{ background: c }}
                    onClick={() => {
                      setHlColor(c);
                      applyStyle({ color: c });
                    }}
                  />
                ))}
              </div>
            )}
            {showTextStyle && (
              <>
                <select
                  className="select select--sm"
                  aria-label="Font"
                  value={selectedItem?.type === "text" ? (selectedItem as BoxItem).font ?? "sans" : font}
                  onChange={(e) => {
                    setFont(e.target.value as FontFamily);
                    applyStyle({ font: e.target.value as FontFamily });
                  }}
                >
                  <option value="sans">Sans</option>
                  <option value="serif">Serif</option>
                  <option value="mono">Mono</option>
                </select>
                <select
                  className="select select--sm"
                  aria-label="Text size"
                  value={selectedItem?.type === "text" ? Math.round((selectedItem as BoxItem).size ?? 12) : fontSize}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setFontSize(v);
                    applyStyle({ size: v });
                  }}
                >
                  {[6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64].map((s) => (
                    <option key={s} value={s}>
                      {s} pt
                    </option>
                  ))}
                </select>
                {selectedItem?.type === "text" && (
                  <>
                    <button className={`editor__toggle${(selectedItem as BoxItem).bold ? " is-on" : ""}`} onClick={() => applyStyle({ bold: !(selectedItem as BoxItem).bold })} aria-label="Bold">
                      <b>B</b>
                    </button>
                    <button className={`editor__toggle${(selectedItem as BoxItem).italic ? " is-on" : ""}`} onClick={() => applyStyle({ italic: !(selectedItem as BoxItem).italic })} aria-label="Italic">
                      <i>I</i>
                    </button>
                  </>
                )}
              </>
            )}
            {showStroke && (
              <select
                className="select select--sm"
                aria-label="Line thickness"
                value={selectedItem && "stroke_width" in selectedItem ? selectedItem.stroke_width ?? 2 : stroke}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setStroke(v);
                  applyStyle({ stroke_width: v });
                }}
              >
                {[1, 2, 3, 4, 6, 8].map((s) => (
                  <option key={s} value={s}>
                    {s} pt line
                  </option>
                ))}
              </select>
            )}
            {selectedItem && (
              <button className="btn btn-ghost btn-sm editor__delete" onClick={() => remove(selectedItem.id)}>
                Delete
              </button>
            )}
          </div>
        )}

        {tool === "pdf_redact" && (
          <div className="editor__props editor__props--col">
            <label className="field" style={{ margin: 0 }}>
              <span className="field__label">Also redact every match of these words</span>
              <input className="input" value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="e.g. ID number, 0821234567, Jane Doe" />
              <span className="field__help">
                Separate with commas. {redactCount} area{redactCount === 1 ? "" : "s"} marked by hand.
              </span>
            </label>
          </div>
        )}
        {tool === "pdf_fill_form" && doc && (
          <div className="editor__props">
            <span className="field__help" style={{ margin: 0 }}>
              {fields.length
                ? `${new Set(fields.map((f) => f.name)).size} fillable fields found.`
                : "No fillable fields in this PDF — use Add text to type on it instead."}
            </span>
            {fields.length > 0 && (
              <label className="check" style={{ marginLeft: "auto" }}>
                <input type="checkbox" checked={flatten} onChange={(e) => setFlatten(e.target.checked)} /> Lock answers (flatten)
              </label>
            )}
          </div>
        )}
        {hint && <p className="editor__hint">{hint}</p>}
      </div>

      <input
        ref={imageInput}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: "none" }}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          const r = await shrinkImage(f);
          if (r) placeImage(r.dataUrl, r.aspect, false);
        }}
      />

      {!doc && <div className="editor__loading">Opening your PDF…</div>}
      {doc && width > 0 && (
        <div className="editor__pages">
          {geoms.map((g, i) => (
            <EditorPage
              key={i}
              doc={doc}
              pageNo={i + 1}
              geom={g}
              width={width}
              tool={tool}
              mode={mode}
              items={items.filter((it) => it.page === i + 1)}
              selected={selected}
              editing={editing}
              fields={fields.filter((f) => f.page === i + 1)}
              fieldValues={fieldValues}
              style={{ color, hlColor, fontSize, font, stroke }}
              onFocusPage={() => setCurrentPage(i + 1)}
              onAdd={(it, opts) => {
                commit((prev) => [...prev, ...(Array.isArray(it) ? it : [it])]);
                const last = Array.isArray(it) ? it[it.length - 1] : it;
                setSelected(last.id);
                if (opts?.edit) setEditing(last.id);
                if (opts?.toSelect) setMode("select");
              }}
              onSelect={(id) => {
                setSelected(id);
                if (id === null) setEditing(null);
              }}
              onEdit={setEditing}
              onUpdate={update}
              onBeginChange={() => {
                history.current.push(items);
                future.current = [];
                syncHist();
              }}
              onRemove={remove}
              onField={(name, value) => {
                setFieldValues((prev) => {
                  const next = { ...prev };
                  // Radio groups: one value per group name.
                  next[name] = value;
                  return next;
                });
                setTouched((prev) => new Set(prev).add(name));
              }}
            />
          ))}
          {pageCount > MAX_PAGES && (
            <p className="field__help" style={{ textAlign: "center" }}>
              Showing the first {MAX_PAGES} of {pageCount} pages. Split the PDF first to edit later pages.
            </p>
          )}
        </div>
      )}

      {sigOpen && (
        <SignaturePad
          onCancel={() => setSigOpen(false)}
          onDone={(r: SignatureResult) => {
            setSigOpen(false);
            placeImage(r.dataUrl, r.aspect, true);
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* One page                                                            */
/* ------------------------------------------------------------------ */

interface PageProps {
  doc: PDFDocumentProxy;
  pageNo: number;
  geom: PageGeom;
  width: number;
  tool: EditorToolName;
  mode: Mode;
  items: Item[];
  selected: string | null;
  editing: string | null;
  fields: FieldWidget[];
  fieldValues: Record<string, FieldValue>;
  style: { color: string; hlColor: string; fontSize: number; font: FontFamily; stroke: number };
  onFocusPage: () => void;
  onAdd: (it: Item | Item[], opts?: { edit?: boolean; toSelect?: boolean }) => void;
  onSelect: (id: string | null) => void;
  onEdit: (id: string | null) => void;
  onUpdate: (id: string, patch: Partial<Item>, record?: boolean) => void;
  onBeginChange: () => void;
  onRemove: (id: string) => void;
  onField: (name: string, value: FieldValue) => void;
}

type Drag =
  | { kind: "create"; type: Mode; x0: number; y0: number; x: number; y: number; points?: [number, number][] }
  | { kind: "move"; id: string; x0: number; y0: number; orig: Item }
  | { kind: "resize"; id: string; x0: number; y0: number; orig: BoxItem };

function EditorPage(props: PageProps) {
  const { doc, pageNo, geom, width, mode, items, selected, editing, style, tool } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(pageNo <= 2);
  const [runs, setRuns] = useState<TextRun[] | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const height = (width * geom.hPts) / geom.wPts;
  const pxPerPt = width / geom.wPts;

  // Render lazily once the page scrolls into view.
  useEffect(() => {
    const el = overlayRef.current;
    if (!el || visible) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let task: { cancel: () => void } | null = null;
    let cancelled = false;
    doc.getPage(pageNo).then((page: PDFPageProxy) => {
      if (cancelled || !canvasRef.current) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: (width / geom.wPts) * dpr });
      const c = canvasRef.current;
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      const t = page.render({ canvas: c, viewport: vp });
      task = t;
      t.promise.catch(() => {});
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, pageNo, width, geom.wPts, visible]);

  // Existing text runs for "Edit text".
  useEffect(() => {
    if (mode !== "edittext" || runs) return;
    let cancelled = false;
    loadTextRuns(doc, pageNo).then((r) => !cancelled && setRuns(r));
    return () => {
      cancelled = true;
    };
  }, [mode, runs, doc, pageNo]);

  const norm = (e: React.PointerEvent | PointerEvent): [number, number] => {
    const r = overlayRef.current!.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };

  const creating = ["rect", "ellipse", "highlight", "whiteout", "redact", "line", "arrow", "ink"].includes(mode);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    props.onFocusPage();
    if (e.button !== 0) return;
    const [x, y] = norm(e);
    if (mode === "text") {
      const lines = 1;
      const it: BoxItem = {
        id: newId(), page: pageNo, type: "text", text: "", x, y: clamp(y - (style.fontSize * 0.6) / geom.hPts),
        w: 0.3, h: (style.fontSize * 1.2 * lines) / geom.hPts, size: style.fontSize, font: style.font, color: style.color,
      };
      props.onAdd(it, { edit: true, toSelect: true });
      e.preventDefault();
      return;
    }
    if (creating) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ kind: "create", type: mode, x0: x, y0: y, x, y, points: mode === "ink" ? [[x, y]] : undefined });
      e.preventDefault();
      return;
    }
    // Click on empty page area in select mode clears the selection.
    if (e.target === overlayRef.current) props.onSelect(null);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const [x, y] = norm(e);
    if (drag.kind === "create") {
      setDrag({ ...drag, x, y, points: drag.points ? [...drag.points, [x, y]] : undefined });
    } else if (drag.kind === "move") {
      const dx = x - drag.x0;
      const dy = y - drag.y0;
      props.onUpdate(drag.id, moved(drag.orig, dx, dy));
    } else if (drag.kind === "resize") {
      const o = drag.orig;
      let w = Math.max(0.01, o.w + (x - drag.x0));
      let h = Math.max(0.005, o.h + (y - drag.y0));
      if (o.type === "image") {
        // keep the picture's proportions
        const ratio = o.h / o.w;
        h = w * ratio;
        if (o.y + h > 1) {
          h = 1 - o.y;
          w = h / ratio;
        }
      }
      const patch: Partial<BoxItem> = { w, h };
      if (o.type === "text" && o.size) {
        // Resizing text scales the font, like most editors.
        const scale = h / o.h;
        patch.size = Math.max(4, Math.round(o.size * scale * 10) / 10);
        patch.w = o.w * scale;
      }
      props.onUpdate(drag.id, patch);
    }
  };

  const onPointerUp = () => {
    if (!drag) return;
    if (drag.kind === "create") {
      const { type, x0, y0, x, y } = drag;
      const bx = Math.min(x0, x);
      const by = Math.min(y0, y);
      const bw = Math.abs(x - x0);
      const bh = Math.abs(y - y0);
      const id = newId();
      if (type === "ink") {
        if (drag.points && drag.points.length > 1) {
          props.onAdd({ id, page: pageNo, type: "ink", points: simplify(drag.points), color: style.color, stroke_width: style.stroke });
        }
      } else if (type === "line" || type === "arrow") {
        if (Math.hypot(x - x0, y - y0) > 0.01) {
          props.onAdd({ id, page: pageNo, type: "line", x1: x0, y1: y0, x2: x, y2: y, color: style.color, stroke_width: style.stroke, arrow: type === "arrow" });
        }
      } else if (bw > 0.005 && bh > 0.004) {
        const base = { id, page: pageNo, x: bx, y: by, w: bw, h: bh };
        const it: BoxItem =
          type === "highlight" ? { ...base, type: "highlight", color: style.hlColor, opacity: 0.35 }
          : type === "whiteout" ? { ...base, type: "whiteout" }
          : type === "redact" ? { ...base, type: "redact" }
          : { ...base, type: type as "rect" | "ellipse", color: style.color, stroke_width: style.stroke, fill: null };
        props.onAdd(it);
      }
    }
    setDrag(null);
  };

  const startMove = (e: React.PointerEvent, it: Item) => {
    if (it.type === "text" && (mode === "text" || mode === "edittext")) {
      // Clicking your own text while adding text edits it instead of
      // starting another box on top.
      e.stopPropagation();
      props.onSelect(it.id);
      props.onEdit(it.id);
      return;
    }
    if (mode !== "select" && !(tool === "pdf_sign" && it.type === "image")) return;
    e.stopPropagation();
    if (editing === it.id) return;
    props.onFocusPage();
    props.onSelect(it.id);
    props.onBeginChange();
    overlayRef.current?.setPointerCapture(e.pointerId);
    const [x, y] = norm(e);
    setDrag({ kind: "move", id: it.id, x0: x, y0: y, orig: it });
  };

  const startResize = (e: React.PointerEvent, it: BoxItem) => {
    e.stopPropagation();
    props.onBeginChange();
    overlayRef.current?.setPointerCapture(e.pointerId);
    const [x, y] = norm(e);
    setDrag({ kind: "resize", id: it.id, x0: x, y0: y, orig: it });
  };

  const editRun = (run: TextRun) => {
    props.onFocusPage();
    const padX = 1.5 / geom.wPts;
    const cover: BoxItem = { id: newId(), page: pageNo, type: "whiteout", x: run.x - padX, y: run.y, w: run.w + 2 * padX, h: run.h };
    const size = Math.round(run.sizePts * 10) / 10;
    const text: BoxItem = {
      id: newId(), page: pageNo, type: "text", text: run.str, x: run.x,
      y: run.baseline - (size * 0.93) / geom.hPts, w: run.w + 0.02, h: (size * 1.2) / geom.hPts,
      size, font: run.font, bold: run.bold, italic: run.italic, color: "#111111",
    };
    props.onAdd([cover, text], { edit: true });
    setRuns((r) => r?.filter((x) => x !== run) ?? null);
  };

  const pending = drag?.kind === "create" ? drag : null;

  return (
    <div className="editor__page" style={{ width, height }}>
      <canvas ref={canvasRef} style={{ width, height }} aria-label={`Page ${pageNo}`} />
      <div
        ref={overlayRef}
        className={`editor__overlay mode-${mode}`}
        style={{ touchAction: creating || drag ? "none" : "auto" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
      >
        {/* lines + ink */}
        <svg className="editor__svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
          <defs>
            <marker id={`arrow-${pageNo}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
            </marker>
          </defs>
          {items.map((it) =>
            it.type === "line" ? (
              <g key={it.id} className={selected === it.id ? "is-selected" : ""} onPointerDown={(e) => startMove(e, it)}>
                <line x1={it.x1 * width} y1={it.y1 * height} x2={it.x2 * width} y2={it.y2 * height} stroke="transparent" strokeWidth={14} />
                <line
                  x1={it.x1 * width} y1={it.y1 * height} x2={it.x2 * width} y2={it.y2 * height}
                  stroke={it.color} strokeWidth={it.stroke_width * pxPerPt} strokeLinecap="round"
                  markerEnd={it.arrow ? `url(#arrow-${pageNo})` : undefined}
                />
              </g>
            ) : it.type === "ink" ? (
              <g key={it.id} className={selected === it.id ? "is-selected" : ""} onPointerDown={(e) => startMove(e, it)}>
                <polyline points={it.points.map(([x, y]) => `${x * width},${y * height}`).join(" ")} fill="none" stroke="transparent" strokeWidth={14} />
                <polyline
                  points={it.points.map(([x, y]) => `${x * width},${y * height}`).join(" ")}
                  fill="none" stroke={it.color} strokeWidth={it.stroke_width * pxPerPt} strokeLinecap="round" strokeLinejoin="round"
                />
              </g>
            ) : null
          )}
          {pending && (pending.type === "line" || pending.type === "arrow") && (
            <line
              x1={pending.x0 * width} y1={pending.y0 * height} x2={pending.x * width} y2={pending.y * height}
              stroke={style.color} strokeWidth={style.stroke * pxPerPt} strokeLinecap="round"
              markerEnd={pending.type === "arrow" ? `url(#arrow-${pageNo})` : undefined}
            />
          )}
          {pending?.points && (
            <polyline
              points={pending.points.map(([x, y]) => `${x * width},${y * height}`).join(" ")}
              fill="none" stroke={style.color} strokeWidth={style.stroke * pxPerPt} strokeLinecap="round" strokeLinejoin="round"
            />
          )}
        </svg>

        {/* boxes, text, images */}
        {items.map((it) =>
          it.type === "line" || it.type === "ink" ? null : (
            <BoxView
              key={it.id}
              it={it}
              pxPerPt={pxPerPt}
              selected={selected === it.id}
              editing={editing === it.id}
              onPointerDown={(e) => startMove(e, it)}
              onDoubleClick={() => it.type === "text" && props.onEdit(it.id)}
              onResize={(e) => startResize(e, it)}
              onText={(text, w, h) => props.onUpdate(it.id, { text, w, h })}
              onBlur={() => {
                props.onEdit(null);
                if (!it.text?.trim()) props.onRemove(it.id);
              }}
            />
          )
        )}

        {pending && !pending.points && pending.type !== "line" && pending.type !== "arrow" && (
          <div
            className={`editor__ghost ghost-${pending.type}`}
            style={{
              left: `${Math.min(pending.x0, pending.x) * 100}%`,
              top: `${Math.min(pending.y0, pending.y) * 100}%`,
              width: `${Math.abs(pending.x - pending.x0) * 100}%`,
              height: `${Math.abs(pending.y - pending.y0) * 100}%`,
              ...(pending.type === "highlight" ? { background: style.hlColor } : {}),
              ...(pending.type === "rect" || pending.type === "ellipse" ? { borderColor: style.color } : {}),
            }}
          />
        )}

        {/* existing text, clickable in Edit text mode */}
        {mode === "edittext" &&
          runs?.map((r, i) => (
            <button
              key={i}
              className="editor__run"
              style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => editRun(r)}
              title="Click to edit"
              aria-label={`Edit "${r.str}"`}
            />
          ))}

        {/* form fields */}
        {props.fields.map((f, i) => (
          <FieldInput key={`${f.name}-${i}`} f={f} value={props.fieldValues[f.name]} pxPerPt={pxPerPt} onChange={(v) => props.onField(f.name, v)} />
        ))}
      </div>
      <span className="editor__pageno">{pageNo}</span>
    </div>
  );
}

function BoxView({
  it, pxPerPt, selected, editing, onPointerDown, onDoubleClick, onResize, onText, onBlur,
}: {
  it: BoxItem;
  pxPerPt: number;
  selected: boolean;
  editing: boolean;
  onPointerDown: (e: React.PointerEvent) => void;
  onDoubleClick: () => void;
  onResize: (e: React.PointerEvent) => void;
  onText: (text: string, w: number, h: number) => void;
  onBlur: () => void;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const style: React.CSSProperties = {
    left: `${it.x * 100}%`,
    top: `${it.y * 100}%`,
    width: `${it.w * 100}%`,
    height: `${it.h * 100}%`,
  };
  useEffect(() => {
    if (editing && ta.current) {
      ta.current.focus();
      ta.current.setSelectionRange(ta.current.value.length, ta.current.value.length);
    }
  }, [editing]);

  let inner: React.ReactNode = null;
  if (it.type === "text") {
    const textStyle: React.CSSProperties = {
      fontFamily: FONT_CSS[it.font ?? "sans"],
      fontSize: (it.size ?? 12) * pxPerPt,
      fontWeight: it.bold ? 700 : 400,
      fontStyle: it.italic ? "italic" : "normal",
      color: it.color ?? "#111111",
      lineHeight: 1.2,
    };
    inner = editing ? (
      <textarea
        ref={ta}
        className="editor__textarea"
        style={textStyle}
        value={it.text ?? ""}
        placeholder="Type here"
        onPointerDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          const el = e.target;
          const parent = el.parentElement!.parentElement!; // overlay
          const lines = Math.max(1, el.value.split("\n").length);
          // Measure the widest line so the box hugs the text.
          const measure = document.createElement("span");
          Object.assign(measure.style, { ...textStyle, fontSize: `${textStyle.fontSize}px`, position: "absolute", visibility: "hidden", whiteSpace: "pre" });
          document.body.appendChild(measure);
          let maxW = 0;
          for (const line of el.value.split("\n")) {
            measure.textContent = line || " ";
            maxW = Math.max(maxW, measure.getBoundingClientRect().width);
          }
          measure.remove();
          const W = parent.clientWidth;
          const H = parent.clientHeight;
          onText(el.value, Math.max(0.05, (maxW + 8) / W), (lines * (it.size ?? 12) * 1.2 * pxPerPt) / H);
        }}
        onBlur={onBlur}
      />
    ) : (
      <div className="editor__text" style={textStyle}>
        {it.text}
      </div>
    );
  } else if (it.type === "image") {
    // eslint-disable-next-line @next/next/no-img-element
    inner = <img src={it.data} alt="" draggable={false} className="editor__img" />;
  }

  const cls =
    it.type === "rect" ? "box-rect"
    : it.type === "ellipse" ? "box-ellipse"
    : it.type === "highlight" ? "box-highlight"
    : it.type === "whiteout" ? "box-whiteout"
    : it.type === "redact" ? "box-redact"
    : `box-${it.type}`;
  const boxStyle: React.CSSProperties = { ...style };
  if (it.type === "rect" || it.type === "ellipse") {
    boxStyle.borderColor = it.color;
    boxStyle.borderWidth = (it.stroke_width ?? 2) * pxPerPt;
    if (it.fill) boxStyle.background = it.fill;
  }
  if (it.type === "highlight") {
    boxStyle.background = it.color;
    boxStyle.opacity = it.opacity ?? 0.35;
  }

  return (
    <div
      data-item={it.id}
      className={`editor__box ${cls}${selected ? " is-selected" : ""}${editing ? " is-editing" : ""}`}
      style={boxStyle}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
    >
      {inner}
      {selected && !editing && <span className="editor__handle" onPointerDown={onResize} aria-label="Resize" />}
    </div>
  );
}

function FieldInput({ f, value, pxPerPt, onChange }: { f: FieldWidget; value: FieldValue | undefined; pxPerPt: number; onChange: (v: FieldValue) => void }) {
  const style: React.CSSProperties = {
    left: `${f.x * 100}%`,
    top: `${f.y * 100}%`,
    width: `${f.w * 100}%`,
    height: `${f.h * 100}%`,
    fontSize: Math.max(9, Math.min(f.h * 1000, 14 * pxPerPt * 1.1)),
  };
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  if (f.type === "checkbox") {
    return (
      <input
        type="checkbox"
        className="editor__field editor__field--check"
        style={style}
        checked={value === true}
        onPointerDown={stop}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={f.name}
      />
    );
  }
  if (f.type === "radiobutton") {
    return (
      <input
        type="radio"
        className="editor__field editor__field--check"
        style={style}
        name={`radio-${f.name}`}
        checked={value === f.exportValue}
        onPointerDown={stop}
        onChange={() => onChange(f.exportValue ?? "")}
        aria-label={`${f.name}: ${f.exportValue}`}
      />
    );
  }
  if (f.type === "combobox" || f.type === "listbox") {
    return (
      <select className="editor__field" style={style} value={(value as string) ?? ""} onPointerDown={stop} onChange={(e) => onChange(e.target.value)} aria-label={f.name}>
        <option value="" />
        {f.options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (f.multiline) {
    return <textarea className="editor__field" style={style} value={(value as string) ?? ""} onPointerDown={stop} onChange={(e) => onChange(e.target.value)} aria-label={f.name} />;
  }
  return <input className="editor__field" style={style} value={(value as string) ?? ""} onPointerDown={stop} onChange={(e) => onChange(e.target.value)} aria-label={f.name} />;
}

function ModeIcon({ mode }: { mode: Mode }) {
  const p = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (mode) {
    case "select":
      return <svg {...p}><path d="M5 3l14 8-6 2-3 6z" /></svg>;
    case "text":
      return <svg {...p}><path d="M5 6V4h14v2M12 4v16M9 20h6" /></svg>;
    case "edittext":
      return <svg {...p}><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13 7l4 4" /></svg>;
    case "whiteout":
      return <svg {...p}><rect x="4" y="7" width="16" height="10" rx="1" /><path d="M8 12h8" strokeDasharray="2 2" /></svg>;
    case "rect":
      return <svg {...p}><rect x="4" y="5" width="16" height="14" rx="1" /></svg>;
    case "ellipse":
      return <svg {...p}><ellipse cx="12" cy="12" rx="9" ry="7" /></svg>;
    case "line":
      return <svg {...p}><path d="M5 19L19 5" /></svg>;
    case "arrow":
      return <svg {...p}><path d="M5 19L19 5M10 5h9v9" /></svg>;
    case "ink":
      return <svg {...p}><path d="M3 17c3-6 5-8 7-6s-1 6 2 6 4-7 9-9" /></svg>;
    case "highlight":
      return <svg {...p}><path d="M4 20h8M14 4l6 6-8 8H6v-6z" /></svg>;
    case "redact":
      return <svg {...p}><rect x="3" y="8" width="18" height="8" fill="currentColor" /></svg>;
    case "image":
      return <svg {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 17l-5-5-8 8" /></svg>;
    case "signature":
      return <svg {...p}><path d="M3 17c2-3 4-9 6-9s0 9 2 9 3-5 5-5 1 4 5 4" /><path d="M3 21h18" /></svg>;
  }
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

/** Scroll a just-placed item (signature, image, date) into view. */
function revealItem(id: string) {
  window.setTimeout(() => {
    document.querySelector(`[data-item="${id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, 60);
}

/** Point through a PDF matrix [a b c d e f]. */
function applyMatrix(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** m1 × m2 for PDF matrices (same as pdf.js Util.transform). */
function multiply(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function moved(it: Item, dx: number, dy: number): Partial<Item> {
  if (it.type === "line") return { x1: it.x1 + dx, y1: it.y1 + dy, x2: it.x2 + dx, y2: it.y2 + dy } as Partial<LineItem>;
  if (it.type === "ink") return { points: it.points.map(([x, y]) => [x + dx, y + dy]) } as Partial<InkItem>;
  return { x: clamp(it.x + dx, -it.w * 0.5, 1 - it.w * 0.5), y: clamp(it.y + dy, -it.h * 0.5, 1 - it.h * 0.5) } as Partial<BoxItem>;
}

/** Drop points closer than ~0.15% of the page to keep payloads small. */
function simplify(points: [number, number][]): [number, number][] {
  const out: [number, number][] = [points[0]];
  for (const p of points.slice(1)) {
    const last = out[out.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.0015) out.push(p);
  }
  if (out.length === 1) out.push(points[points.length - 1]);
  return out.map(([x, y]) => [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000]);
}

function toWire(it: Item): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...it };
  delete rest.id;
  return rest;
}

function hydrate(initial?: EditorPayload): Item[] {
  const out: Item[] = [];
  for (const raw of initial?.items ?? []) out.push({ ...(raw as unknown as Item), id: newId() });
  for (const raw of initial?.redact?.boxes ?? []) out.push({ ...(raw as unknown as BoxItem), type: "redact", id: newId() });
  return out;
}

async function shrinkImage(f: File): Promise<{ dataUrl: string; aspect: number } | null> {
  const url = URL.createObjectURL(f);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const max = 1600;
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * s));
    c.height = Math.max(1, Math.round(img.naturalHeight * s));
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const keepAlpha = f.type === "image/png" || f.type === "image/gif" || f.type === "image/webp";
    return { dataUrl: c.toDataURL(keepAlpha ? "image/png" : "image/jpeg", 0.9), aspect: c.width / c.height };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadTextRuns(doc: PDFDocumentProxy, pageNo: number): Promise<TextRun[]> {
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const styles = content.styles as Record<string, { fontFamily?: string }>;
  const runs: TextRun[] = [];
  for (const raw of content.items) {
    const item = raw as { str: string; transform: number[]; width: number; height: number; fontName: string };
    if (!item.str || !item.str.trim()) continue;
    const tx = multiply(vp.transform, item.transform);
    // Only horizontal text (as displayed) can be edited this way.
    if (Math.abs(tx[1]) > 0.01 * Math.abs(tx[0]) + 0.01) continue;
    const fontHeight = Math.hypot(tx[2], tx[3]);
    if (fontHeight < 2) continue;
    const family = `${item.fontName} ${styles[item.fontName]?.fontFamily ?? ""}`.toLowerCase();
    const font: FontFamily = /mono|courier/.test(family) ? "mono" : /serif|times|georgia|garamond|roman/.test(family) && !/sans/.test(family) ? "serif" : "sans";
    const left = tx[4];
    const baseline = tx[5];
    runs.push({
      str: item.str,
      x: left / vp.width,
      y: (baseline - fontHeight * 0.95) / vp.height,
      w: item.width / vp.width,
      h: (fontHeight * 1.22) / vp.height,
      baseline: baseline / vp.height,
      sizePts: fontHeight,
      font,
      bold: /bold|black|heavy|semibold/.test(family),
      italic: /italic|oblique/.test(family),
    });
  }
  return runs;
}

async function loadFields(doc: PDFDocumentProxy): Promise<FieldWidget[]> {
  // Read widgets straight from each page's annotations — getFieldObjects()
  // comes back empty for some perfectly valid AcroForms (e.g. reportlab's).
  type Raw = {
    subtype?: string; fieldType?: string; fieldName?: string; rect?: number[]; fieldValue?: unknown;
    checkBox?: boolean; radioButton?: boolean; pushButton?: boolean; exportValue?: string; buttonValue?: string;
    combo?: boolean; multiLine?: boolean; readOnly?: boolean; hidden?: boolean;
    options?: { exportValue: string; displayValue: string }[];
  };
  const out: FieldWidget[] = [];
  const n = Math.min(doc.numPages, MAX_PAGES);
  for (let pageNo = 1; pageNo <= n; pageNo++) {
    const page = await doc.getPage(pageNo);
    const vp = page.getViewport({ scale: 1 });
    let annots: Raw[] = [];
    try {
      annots = (await page.getAnnotations()) as Raw[];
    } catch {
      continue;
    }
    for (const a of annots) {
      if (a.subtype !== "Widget" || !a.fieldName || !a.rect || a.readOnly || a.hidden) continue;
      let type: FieldWidget["type"] | null = null;
      let exportValue: string | undefined;
      if (a.fieldType === "Tx") type = "text";
      else if (a.fieldType === "Ch") type = a.combo ? "combobox" : "listbox";
      else if (a.fieldType === "Btn" && a.checkBox) {
        type = "checkbox";
        exportValue = a.exportValue;
      } else if (a.fieldType === "Btn" && a.radioButton) {
        type = "radiobutton";
        exportValue = a.buttonValue;
      }
      if (!type) continue;
      const [x1, y1] = applyMatrix(vp.transform, a.rect[0], a.rect[1]);
      const [x2, y2] = applyMatrix(vp.transform, a.rect[2], a.rect[3]);
      const v = Array.isArray(a.fieldValue) ? a.fieldValue[0] : a.fieldValue;
      out.push({
        name: a.fieldName, type, page: pageNo,
        x: Math.min(x1, x2) / vp.width, y: Math.min(y1, y2) / vp.height,
        w: Math.abs(x2 - x1) / vp.width, h: Math.abs(y2 - y1) / vp.height,
        exportValue,
        options: a.options?.map((o) => ({ value: o.exportValue, label: o.displayValue })),
        multiline: a.multiLine,
        initial: v === undefined || v === null ? undefined : String(v),
      });
    }
  }
  return out;
}

function initialFieldValues(widgets: FieldWidget[]): Record<string, FieldValue> {
  // Start from whatever the PDF already has filled in.
  const out: Record<string, FieldValue> = {};
  for (const w of widgets) {
    if (w.type === "checkbox") {
      if (!(w.name in out) || out[w.name] === false) out[w.name] = !!w.initial && w.initial !== "Off" && w.initial === (w.exportValue ?? w.initial);
    } else if (!(w.name in out)) {
      out[w.name] = w.initial && w.initial !== "Off" ? w.initial : "";
    }
  }
  return out;
}
