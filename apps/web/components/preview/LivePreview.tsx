"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PdfPages, { PageOverlay, PageRef } from "./PdfPages";
import { checkerboardStyle, formatBytes, previewKind } from "./FilePreview";
import { parsePageSpec } from "@/lib/toolOptions";

/**
 * Client-side "what will this tool do" previews. Each branch re-implements
 * the visible effect of the matching backend handler (apps/api/services/
 * engines/*.py) in the browser — same defaults, same geometry — so the
 * user sees changes as they adjust settings, before spending anything.
 * The real output still comes from the server; this is a faithful sketch,
 * not the result itself (the Result step shows the real thing).
 */

type Opts = Record<string, unknown>;

interface Props {
  tool: string;
  file: File;
  extraFiles: File[];
  options: Opts;
  /** For interactive previews (crop box) that set options themselves. */
  onOptionsPatch: (patch: Opts) => void;
}

const IMAGE_TARGETS = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "tiff", "ico", "avif"];
const BROWSER_ENCODABLE: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
const PAGE_COLORS = ["#ff7a3d", "#4dd0e1", "#4ade80", "#c084fc", "#facc15", "#f472b6"];

/** Does this tool + file combination have a live preview? */
export function hasLivePreview(tool: string, file: File | null): boolean {
  if (!file) return false;
  return hasLivePreviewKind(tool, previewKind(file.type, file.name));
}

/** Same check by file kind — used for the "live preview" badge in the catalog. */
export function hasLivePreviewKind(tool: string, kind: string): boolean {
  const [src, dst] = tool.includes("_to_") ? tool.split("_to_") : [null, null];
  if (kind === "image") {
    return (
      ["image_rotate", "image_resize", "image_crop", "image_watermark", "image_compress", "image_convert", "webp_convert", "image_to_pdf"].includes(tool) ||
      (!!src && (IMAGE_TARGETS.includes(dst!) || dst === "pdf"))
    );
  }
  if (kind === "pdf") return tool.startsWith("pdf_") && tool !== "pdf_compare";
  if (kind === "video" || kind === "audio") {
    return [
      "video_trim", "audio_trim", "video_watermark", "video_mute", "video_resize",
      "video_merge", "audio_merge",
    ].includes(tool);
  }
  return false;
}

export default function LivePreview(props: Props) {
  const kind = previewKind(props.file.type, props.file.name);
  if (kind === "image") return <ImageLive {...props} />;
  if (kind === "pdf") return <PdfLive {...props} />;
  if (kind === "video" || kind === "audio") return <MediaLive {...props} kind={kind} />;
  return null;
}

/* ------------------------------------------------------------------ */
/* Shared                                                              */
/* ------------------------------------------------------------------ */

function useObjectUrl(blob: Blob | null): string | null {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  return url;
}

function useImage(file: File): HTMLImageElement | null {
  const url = useObjectUrl(file);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!url) return;
    const el = new Image();
    el.onload = () => setImg(el);
    el.src = url;
  }, [url]);
  return img;
}

function Panel({ title, children, note }: { title: string; children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div style={styles.panel}>
      <div style={styles.panelTitle}>{title}</div>
      {children}
      {note && <div style={styles.panelNote}>{note}</div>}
    </div>
  );
}

const PREVIEW_MAX = 420;

/* ------------------------------------------------------------------ */
/* Images                                                              */
/* ------------------------------------------------------------------ */

function ImageLive({ tool, file, options, onOptionsPatch }: Props) {
  const img = useImage(file);
  if (!img) return <div style={styles.muted}>Loading image…</div>;
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const dst = tool.includes("_to_") ? tool.split("_to_")[1] : null;

  if (tool === "image_crop") return <CropEditor img={img} options={options} onOptionsPatch={onOptionsPatch} />;
  if (tool === "image_to_pdf" || dst === "pdf") return <ImageOnPage img={img} />;

  let result: React.ReactNode = null;
  let note: React.ReactNode = null;

  if (tool === "image_rotate") {
    const angle = Number(options.angle ?? 90);
    result = <RotatedImage img={img} angle={angle} />;
    const rad = (angle * Math.PI) / 180;
    const nw = Math.round(Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad)));
    const nh = Math.round(Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad)));
    note = `${angle}° clockwise → ${nw} × ${nh} px`;
  } else if (tool === "image_resize") {
    let tw = options.width ? Number(options.width) : 0;
    let th = options.height ? Number(options.height) : 0;
    if (!tw && !th) {
      result = <div style={styles.muted}>Enter a width and/or height.</div>;
    } else {
      if (tw && !th) th = Math.round(h * (tw / w));
      else if (th && !tw) tw = Math.round(w * (th / h));
      result = <ResizedImage img={img} width={tw} height={th} />;
      note = `${w} × ${h} → ${tw} × ${th} px`;
    }
  } else if (tool === "image_watermark") {
    result = <WatermarkedImage img={img} text={String(options.text ?? "TweakHub")} />;
  } else if (tool === "image_compress") {
    const q = Number(options.quality ?? 60);
    return <EncodedCompare img={img} file={file} mime="image/jpeg" quality={q / 100} label={`JPEG quality ${q}`} />;
  } else {
    // image_convert / webp_convert / png_to_jpg-style pairs
    const target = String(options.target_format ?? dst ?? "png").toLowerCase();
    const mime = BROWSER_ENCODABLE[target];
    if (mime) return <EncodedCompare img={img} file={file} mime={mime} quality={0.92} label={`Saved as ${target.toUpperCase()}`} />;
    result = <StaticImage img={img} />;
    note = `Will be saved as ${target.toUpperCase()} (${w} × ${h} px). Your browser can't render ${target.toUpperCase()} — the result step shows the real file.`;
  }

  return (
    <div style={styles.sideBySide}>
      <Panel title="Original" note={`${w} × ${h} px · ${formatBytes(file.size)}`}>
        <StaticImage img={img} />
      </Panel>
      <Panel title="Preview" note={note}>
        {result}
      </Panel>
    </div>
  );
}

function useCanvasDraw(draw: (canvas: HTMLCanvasElement) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) draw(ref.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

function fit(w: number, h: number, max = PREVIEW_MAX) {
  const s = Math.min(1, max / Math.max(w, h));
  return { s, w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

function StaticImage({ img }: { img: HTMLImageElement }) {
  const ref = useCanvasDraw((c) => {
    const { w, h } = fit(img.naturalWidth, img.naturalHeight);
    c.width = w;
    c.height = h;
    c.getContext("2d")!.drawImage(img, 0, 0, w, h);
  }, [img]);
  return <canvas ref={ref} style={styles.canvas} />;
}

function RotatedImage({ img, angle }: { img: HTMLImageElement; angle: number }) {
  const ref = useCanvasDraw((c) => {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const rad = (angle * Math.PI) / 180;
    const bw = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad));
    const bh = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad));
    const f = fit(bw, bh);
    c.width = f.w;
    c.height = f.h;
    const ctx = c.getContext("2d")!;
    ctx.translate(f.w / 2, f.h / 2);
    ctx.rotate(rad); // canvas rotates clockwise for positive angles, like the engine's img.rotate(-angle)
    ctx.drawImage(img, (-w * f.s) / 2, (-h * f.s) / 2, w * f.s, h * f.s);
  }, [img, angle]);
  return <canvas ref={ref} style={{ ...styles.canvas, ...checkerboardStyle }} />;
}

function ResizedImage({ img, width, height }: { img: HTMLImageElement; width: number; height: number }) {
  const ref = useCanvasDraw((c) => {
    const f = fit(width, height);
    c.width = f.w;
    c.height = f.h;
    c.getContext("2d")!.drawImage(img, 0, 0, f.w, f.h);
  }, [img, width, height]);
  return <canvas ref={ref} style={styles.canvas} />;
}

function WatermarkedImage({ img, text }: { img: HTMLImageElement; text: string }) {
  const ref = useCanvasDraw((c) => {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const f = fit(w, h);
    c.width = f.w;
    c.height = f.h;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0, f.w, f.h);
    // Engine: font size max(20, width // 15), drawn at (10%, 85%), white @ 160/255 alpha.
    const size = Math.max(20, Math.floor(w / 15)) * f.s;
    ctx.font = `${size}px "DejaVu Sans", Arial, sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(255,255,255,0.63)";
    ctx.fillText(text, w * 0.1 * f.s, h * 0.85 * f.s);
  }, [img, text]);
  return <canvas ref={ref} style={styles.canvas} />;
}

/** Re-encodes in the browser to show real quality + size, next to the original. */
function EncodedCompare({
  img,
  file,
  mime,
  quality,
  label,
}: {
  img: HTMLImageElement;
  file: File;
  mime: string;
  quality: number;
  label: string;
}) {
  const [out, setOut] = useState<Blob | null>(null);
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d")!;
      if (mime === "image/jpeg") {
        // JPEG has no transparency — the engine flattens to RGB.
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, c.width, c.height);
      }
      ctx.drawImage(img, 0, 0);
      c.toBlob((b) => !cancelled && setOut(b), mime, quality);
    }, 150); // debounce slider drags
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [img, mime, quality]);
  const outUrl = useObjectUrl(out);
  const delta = out ? Math.round((1 - out.size / file.size) * 100) : null;

  return (
    <div style={styles.sideBySide}>
      <Panel title="Original" note={`${img.naturalWidth} × ${img.naturalHeight} px · ${formatBytes(file.size)}`}>
        <StaticImage img={img} />
      </Panel>
      <Panel
        title="Preview"
        note={
          out
            ? `${label} · about ${formatBytes(out.size)}${delta !== null ? (delta >= 0 ? ` (${delta}% smaller)` : ` (${-delta}% larger)`) : ""}`
            : "Encoding…"
        }
      >
        {outUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- blob: URL
          <img src={outUrl} alt="preview" style={{ ...styles.canvas, maxHeight: PREVIEW_MAX }} />
        )}
      </Panel>
    </div>
  );
}

function ImageOnPage({ img }: { img: HTMLImageElement }) {
  return (
    <Panel title="Preview" note="Your image as a one-page PDF">
      <div style={{ display: "flex", justifyContent: "center" }}>
        <div style={{ background: "#fff", padding: 6, boxShadow: "0 2px 8px rgba(0,0,0,.4)", borderRadius: 2 }}>
          <StaticImage img={img} />
        </div>
      </div>
    </Panel>
  );
}

/** Drag on the image to choose the crop box — writes options.box = [left, top, right, bottom]. */
function CropEditor({
  img,
  options,
  onOptionsPatch,
}: {
  img: HTMLImageElement;
  options: Opts;
  onOptionsPatch: (p: Opts) => void;
}) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const box = (Array.isArray(options.box) ? options.box : [w * 0.1, h * 0.1, w * 0.9, h * 0.9]) as number[];
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const surface = useRef<HTMLDivElement>(null);

  // Send the default box up once so "Run" uses exactly what's shown.
  useEffect(() => {
    if (!Array.isArray(options.box)) onOptionsPatch({ box: box.map(Math.round) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toImage = (e: React.PointerEvent) => {
    const r = surface.current!.getBoundingClientRect();
    const x = Math.min(Math.max(e.clientX - r.left, 0), r.width);
    const y = Math.min(Math.max(e.clientY - r.top, 0), r.height);
    return { x: (x / r.width) * w, y: (y / r.height) * h };
  };

  const [l, t, r, b] = box;
  const cropped = useCanvasDraw((c) => {
    const cw = Math.max(1, r - l);
    const ch = Math.max(1, b - t);
    const g = fit(cw, ch, 300);
    c.width = g.w;
    c.height = g.h;
    c.getContext("2d")!.drawImage(img, l, t, cw, ch, 0, 0, g.w, g.h);
  }, [img, l, t, r, b]);

  return (
    <div style={styles.sideBySide}>
      <Panel title="Drag on the image to choose the area to keep" note={`Keeping ${Math.round(r - l)} × ${Math.round(b - t)} px of ${w} × ${h}`}>
        <div
          ref={surface}
          style={{ position: "relative", display: "inline-block", lineHeight: 0, maxWidth: "100%", touchAction: "none", cursor: "crosshair", overflow: "hidden" }}
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            setDrag(toImage(e));
          }}
          onPointerMove={(e) => {
            if (!drag) return;
            const p = toImage(e);
            const nb = [Math.min(drag.x, p.x), Math.min(drag.y, p.y), Math.max(drag.x, p.x), Math.max(drag.y, p.y)];
            if (nb[2] - nb[0] > 4 && nb[3] - nb[1] > 4) onOptionsPatch({ box: nb.map(Math.round) });
          }}
          onPointerUp={() => setDrag(null)}
        >
          <StaticImage img={img} />
          <div
            style={{
              position: "absolute",
              left: `${(l / w) * 100}%`,
              top: `${(t / h) * 100}%`,
              width: `${((r - l) / w) * 100}%`,
              height: `${((b - t) / h) * 100}%`,
              border: "2px dashed var(--accent)",
              boxShadow: "0 0 0 9999px rgba(0,0,0,.55)",
              pointerEvents: "none",
            }}
          />
        </div>
      </Panel>
      <Panel title="Preview">
        <canvas ref={cropped} style={styles.canvas} />
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* PDFs                                                                */
/* ------------------------------------------------------------------ */

function useArrayBuffers(files: File[]): ArrayBuffer[] | null {
  const [bufs, setBufs] = useState<ArrayBuffer[] | null>(null);
  const key = files.map((f) => `${f.name}:${f.size}:${f.lastModified}`).join("|");
  useEffect(() => {
    let cancelled = false;
    Promise.all(files.map((f) => f.arrayBuffer())).then((b) => !cancelled && setBufs(b));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return bufs;
}

function PdfLive({ tool, file, extraFiles, options }: Props) {
  const isMerge = tool === "pdf_merge";
  const files = useMemo(() => (isMerge ? [file, ...extraFiles] : [file]), [isMerge, file, extraFiles]);
  const sources = useArrayBuffers(files);
  const [counts, setCounts] = useState<number[]>([]);

  const angle = tool === "pdf_rotate" ? Number(options.angle ?? 90) : 0;
  const text = String(options.text ?? "TweakHub");
  const start = Number(options.start ?? 1);
  const margin = Number(options.margin_percent ?? 10);
  const pagesSpec = String(options.pages ?? "");
  const rangesSpec = String(options.page_ranges ?? "");
  const order = Array.isArray(options.order) ? (options.order as number[]) : [];
  const orderKey = order.join(",");
  const password = tool === "pdf_unlock" ? String(options.password ?? "") : undefined;

  const overlay = useMemo<PageOverlay | undefined>(() => {
    if (tool === "pdf_watermark") {
      return (ctx, info) => {
        // Engine draws on a US-letter canvas: centre (306, 396)pt, 45°, Helvetica-Bold 60pt, 50% grey @ 30%.
        ctx.save();
        ctx.translate(306 * info.scale, info.height - 396 * info.scale);
        ctx.rotate(-Math.PI / 4);
        ctx.font = `bold ${60 * info.scale}px Helvetica, Arial, sans-serif`;
        ctx.fillStyle = "rgba(128,128,128,0.3)";
        ctx.textAlign = "center";
        ctx.fillText(text, 0, 0);
        ctx.restore();
      };
    }
    if (tool === "pdf_add_page_numbers") {
      return (ctx, info, ref) => {
        const x = info.width / 2;
        const y = info.height - 20 * info.scale;
        // Real size (Helvetica 10pt) plus a highlight ring so it's findable on a thumbnail.
        ctx.beginPath();
        ctx.arc(x, y - 3.5 * info.scale, 12 * info.scale + 4, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255,122,61,0.9)";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.font = `${10 * info.scale}px Helvetica, Arial, sans-serif`;
        ctx.fillStyle = "#000";
        ctx.textAlign = "center";
        ctx.fillText(String(start + ref.page - 1), x, y);
      };
    }
    if (tool === "pdf_crop") {
      return (ctx, info) => {
        const dx = (info.width * margin) / 100;
        const dy = (info.height * margin) / 100;
        ctx.save();
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.fillRect(0, 0, info.width, dy);
        ctx.fillRect(0, info.height - dy, info.width, dy);
        ctx.fillRect(0, dy, dx, info.height - 2 * dy);
        ctx.fillRect(info.width - dx, dy, dx, info.height - 2 * dy);
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = "#ff7a3d";
        ctx.lineWidth = 2;
        ctx.strokeRect(dx, dy, info.width - 2 * dx, info.height - 2 * dy);
        ctx.restore();
      };
    }
    return undefined;
  }, [tool, text, start, margin]);

  const pages = useCallback(
    (pc: number[]): PageRef[] => {
      const n = pc[0] ?? 0;
      const all = (label = (p: number) => `Page ${p}`) => Array.from({ length: n }, (_, i) => ({ doc: 0, page: i + 1, label: label(i + 1) }));
      if (tool === "pdf_merge") {
        let k = 0;
        return pc.flatMap((count, d) =>
          Array.from({ length: count }, (_, i) => ({
            doc: d,
            page: i + 1,
            label: `${++k} · file ${d + 1} p${i + 1}`,
            outline: PAGE_COLORS[d % PAGE_COLORS.length],
          }))
        );
      }
      if (tool === "pdf_extract_pages") {
        const keep = new Set(parsePageSpec(pagesSpec, n));
        return all((p) => (keep.has(p) ? `Page ${p} · kept` : `Page ${p}`)).map((r) => ({ ...r, dimmed: !keep.has(r.page) }));
      }
      if (tool === "pdf_organize") {
        if (!order.length) return all();
        return order.map((p, i) => ({ doc: 0, page: p, label: `New p${i + 1} (was p${p})` }));
      }
      if (tool === "pdf_split") {
        if (!rangesSpec.trim()) return all((p) => `File ${p}`).map((r, i) => ({ ...r, outline: PAGE_COLORS[i % PAGE_COLORS.length] }));
        const out: PageRef[] = [];
        rangesSpec
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((range, g) => {
            for (const p of parsePageSpec(range, n)) {
              out.push({ doc: 0, page: p, label: `File ${g + 1} · p${p}`, outline: PAGE_COLORS[g % PAGE_COLORS.length] });
            }
          });
        return out;
      }
      if (tool === "pdf_to_jpg" || tool === "pdf_to_png" || tool === "pdf_to_tiff") {
        const ext = tool.split("_to_")[1];
        return all((p) => `page-${p}.${ext}`);
      }
      return all();
    },
    // orderKey stands in for `order` (a fresh array each render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tool, pagesSpec, rangesSpec, orderKey]
  );

  if (!sources) return <div style={styles.muted}>Loading PDF…</div>;

  const n = counts[0] ?? 0;
  const caption = pdfCaption(tool, { n, counts, pagesSpec, rangesSpec, order, angle, margin });

  return (
    <Panel title="Preview" note={caption}>
      <PdfPages
        sources={sources}
        pages={pages}
        rotation={angle}
        overlay={overlay}
        password={password}
        maxTiles={tool === "pdf_merge" ? 16 : 12}
        thumbWidth={tool === "pdf_rotate" && angle % 180 !== 0 ? 170 : 140}
        onPageCounts={setCounts}
      />
    </Panel>
  );
}

function pdfCaption(
  tool: string,
  c: { n: number; counts: number[]; pagesSpec: string; rangesSpec: string; order: number[]; angle: number; margin: number }
): string | undefined {
  switch (tool) {
    case "pdf_rotate":
      return `Every page rotated ${c.angle}° clockwise`;
    case "pdf_watermark":
      return "Watermark drawn diagonally across every page";
    case "pdf_add_page_numbers":
      return "Page numbers added at the bottom centre (circled here so you can spot them)";
    case "pdf_crop":
      return `The darkened ${c.margin}% border is trimmed off every page`;
    case "pdf_extract_pages": {
      const k = parsePageSpec(c.pagesSpec, c.n).length;
      return c.pagesSpec ? `Result: ${k} page${k === 1 ? "" : "s"} — faded pages are removed` : "Enter the pages to keep";
    }
    case "pdf_organize":
      return c.order.length ? `Result: ${c.order.length} pages in the order shown` : "Enter the new page order, e.g. 3,1,2";
    case "pdf_split": {
      const files = c.rangesSpec.trim() ? c.rangesSpec.split(",").filter((s) => s.trim()).length : c.n;
      return `Result: ${files} separate PDF${files === 1 ? "" : "s"} (zipped) — colours show which file each page goes into`;
    }
    case "pdf_merge": {
      const total = c.counts.reduce((a, b) => a + b, 0);
      return c.counts.length > 1 ? `Result: one ${total}-page PDF, in the order shown` : "Add the PDFs to append below";
    }
    case "pdf_to_jpg":
    case "pdf_to_png":
    case "pdf_to_tiff":
      return c.n > 1 ? `Result: ${c.n} images, downloaded as a ZIP` : "Result: one image";
    case "pdf_protect":
      return "Pages are unchanged — opening the result will ask for your password";
    case "pdf_unlock":
      return "If you can see the pages, the password is right — the result opens without one";
    default:
      return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* Video / audio                                                       */
/* ------------------------------------------------------------------ */

function MediaLive({ tool, file, extraFiles, options, kind }: Props & { kind: "video" | "audio" }) {
  const url = useObjectUrl(file);
  if (!url) return null;

  if (tool === "video_merge" || tool === "audio_merge") {
    return (
      <Panel title="Preview" note={extraFiles.length ? "Played back to back in this order" : "Add the files to append below"}>
        <MergeList files={[file, ...extraFiles]} kind={kind} />
      </Panel>
    );
  }
  if (tool === "video_trim" || tool === "audio_trim") {
    return (
      <TrimPreview
        url={url}
        kind={kind}
        start={Number(options.start ?? 0)}
        duration={options.duration != null ? Number(options.duration) : null}
      />
    );
  }
  if (tool === "video_watermark") return <WatermarkVideo url={url} text={String(options.text ?? "TweakHub")} />;
  if (tool === "video_mute") {
    return (
      <Panel title="Preview" note="The result has no sound">
        <video src={url} controls muted style={styles.media} />
      </Panel>
    );
  }
  if (tool === "video_resize") {
    return <ResizeVideo url={url} width={Number(options.width ?? -2)} height={Number(options.height ?? -2)} />;
  }
  return null;
}

function MergeList({ files, kind }: { files: File[]; kind: "video" | "audio" }) {
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  return (
    <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8 }}>
      {urls.map((u, i) => (
        <li key={u}>
          <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>{files[i].name}</div>
          {kind === "video" ? <video src={u} controls style={{ ...styles.media, maxHeight: 160 }} /> : <audio src={u} controls style={{ width: "100%" }} />}
        </li>
      ))}
    </ol>
  );
}

function TrimPreview({ url, kind, start, duration }: { url: string; kind: "video" | "audio"; start: number; duration: number | null }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [total, setTotal] = useState(0);
  const end = duration != null ? start + duration : total;

  useEffect(() => {
    const el = ref.current;
    if (el && el.readyState >= 1) el.currentTime = Math.min(start, el.duration || start);
  }, [start]);

  const playSelection = () => {
    const el = ref.current;
    if (!el) return;
    el.currentTime = start;
    el.play();
  };

  const pct = (x: number) => (total ? `${Math.min(100, Math.max(0, (x / total) * 100))}%` : "0%");

  return (
    <Panel
      title="Preview"
      note={total ? `Keeping ${fmtTime(start)} → ${fmtTime(Math.min(end, total))} (${fmtTime(Math.max(0, Math.min(end, total) - start))}) of ${fmtTime(total)}` : "Loading…"}
    >
      {kind === "video" ? (
        <video
          ref={ref}
          src={url}
          controls
          style={styles.media}
          onLoadedMetadata={(e) => {
            setTotal(e.currentTarget.duration);
            e.currentTarget.currentTime = start;
          }}
          onTimeUpdate={(e) => {
            if (duration != null && e.currentTarget.currentTime >= end) e.currentTarget.pause();
          }}
        />
      ) : (
        <audio
          ref={ref}
          src={url}
          controls
          style={{ width: "100%" }}
          onLoadedMetadata={(e) => {
            setTotal(e.currentTarget.duration);
            e.currentTarget.currentTime = start;
          }}
          onTimeUpdate={(e) => {
            if (duration != null && e.currentTarget.currentTime >= end) e.currentTarget.pause();
          }}
        />
      )}
      <div style={styles.timeline}>
        <div style={{ ...styles.timelineSel, left: pct(start), width: total ? `calc(${pct(Math.min(end, total))} - ${pct(start)})` : 0 }} />
      </div>
      <button type="button" onClick={playSelection} style={styles.smallButton}>
        ▶ Play the part you&apos;re keeping
      </button>
    </Panel>
  );
}

function WatermarkVideo({ url, text }: { url: string; text: string }) {
  const [scale, setScale] = useState(1);
  const ref = useRef<HTMLVideoElement>(null);
  const update = () => {
    const v = ref.current;
    if (v && v.videoWidth) setScale(v.clientWidth / v.videoWidth);
  };
  useEffect(() => {
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return (
    <Panel title="Preview" note="Text is burned into the bottom-left corner of every frame">
      <div style={{ position: "relative", display: "inline-block", maxWidth: "100%" }}>
        <video ref={ref} src={url} controls style={styles.media} onLoadedMetadata={update} />
        {/* Engine: drawtext fontsize=24, white, x=10, y=h-th-10 (in video pixels) */}
        <div
          style={{
            position: "absolute",
            left: 10 * scale,
            bottom: 10 * scale + 36, // keep clear of the native controls bar
            fontSize: 24 * scale,
            color: "#fff",
            pointerEvents: "none",
            fontFamily: '"DejaVu Sans", Arial, sans-serif',
            lineHeight: 1,
          }}
        >
          {text}
        </div>
      </div>
    </Panel>
  );
}

function ResizeVideo({ url, width, height }: { url: string; width: number; height: number }) {
  const [src, setSrc] = useState<{ w: number; h: number } | null>(null);
  let note = "Loading…";
  let box: { w: number; h: number } | null = null;
  if (src) {
    let w = width;
    let h = height;
    // ffmpeg scale: -1/-2 keeps aspect (-2 rounds to an even number).
    if (w <= 0 && h <= 0) {
      w = src.w;
      h = src.h;
    } else if (w <= 0) w = Math.round((src.w * h) / src.h / 2) * 2;
    else if (h <= 0) h = Math.round((src.h * w) / src.w / 2) * 2;
    box = { w, h };
    note = `${src.w} × ${src.h} → ${w} × ${h} px`;
  }
  const f = box ? fit(box.w, box.h, 380) : null;
  return (
    <Panel title="Preview" note={note}>
      <video
        src={url}
        controls
        onLoadedMetadata={(e) => setSrc({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
        style={f ? { width: f.w, height: f.h, objectFit: "fill", background: "#000", maxWidth: "100%", display: "block" } : styles.media}
      />
    </Panel>
  );
}

function fmtTime(s: number): string {
  if (!Number.isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec < 10 ? "0" : ""}${sec.toFixed(1)}`;
}

const styles: Record<string, React.CSSProperties> = {
  sideBySide: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 },
  panel: { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: 12, minWidth: 0 },
  panelTitle: { fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, color: "var(--text-muted)", marginBottom: 8 },
  panelNote: { fontSize: 12, color: "var(--text-muted)", marginTop: 8 },
  canvas: { display: "block", maxWidth: "100%", margin: "0 auto" },
  media: { maxWidth: "100%", maxHeight: 320, display: "block", background: "#000" },
  muted: { color: "var(--text-muted)", fontSize: 13, padding: 16 },
  timeline: { position: "relative", height: 8, background: "var(--surface-2)", borderRadius: 4, marginTop: 10 },
  timelineSel: { position: "absolute", top: 0, bottom: 0, background: "var(--accent)", borderRadius: 4 },
  smallButton: {
    marginTop: 10,
    padding: "6px 12px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--surface-2)",
    color: "var(--text)",
    fontSize: 13,
  },
};
