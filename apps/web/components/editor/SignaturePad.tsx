"use client";

import { useEffect, useRef, useState } from "react";

export interface SignatureResult {
  dataUrl: string;
  /** width / height of the trimmed image. */
  aspect: number;
}

type Tab = "draw" | "type" | "upload";

const INKS = ["#111827", "#1e3a8a", "#0f766e"];
const SCRIPT_FONTS = [
  { label: "Flowing", css: "'Segoe Script', 'Brush Script MT', 'Lucida Handwriting', cursive" },
  { label: "Classic", css: "'Snell Roundhand', 'Apple Chancery', 'Monotype Corsiva', cursive" },
  { label: "Neat", css: "'Bradley Hand', 'Comic Sans MS', 'Segoe Print', cursive" },
];

/**
 * Draw / type / upload a signature and hand back a trimmed, transparent PNG.
 * Used by Sign PDF (and the signature button in Edit / Fill Form).
 */
export default function SignaturePad({ onDone, onCancel }: { onDone: (r: SignatureResult) => void; onCancel: () => void }) {
  const [tab, setTab] = useState<Tab>("draw");
  const [ink, setInk] = useState(INKS[0]);
  const [typed, setTyped] = useState("");
  const [font, setFont] = useState(SCRIPT_FONTS[0].css);
  const [upload, setUpload] = useState<HTMLImageElement | null>(null);
  const [removeBg, setRemoveBg] = useState(true);
  const [hasInk, setHasInk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const drawCanvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  useEffect(() => {
    const c = drawCanvas.current;
    if (!c || tab !== "draw") return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth;
    const h = c.clientHeight;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }, [tab]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const clear = () => {
    const c = drawCanvas.current;
    if (!c) return;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    setHasInk(false);
  };

  function finish() {
    setError(null);
    let source: HTMLCanvasElement | null = null;
    if (tab === "draw") {
      if (!hasInk) return setError("Draw your signature in the box first.");
      source = drawCanvas.current;
    } else if (tab === "type") {
      if (!typed.trim()) return setError("Type your name first.");
      source = renderTyped(typed.trim(), font, ink);
    } else {
      if (!upload) return setError("Choose an image of your signature first.");
      source = renderUpload(upload, removeBg);
    }
    const trimmed = source && trim(source);
    if (!trimmed) return setError("The signature looks empty — try again.");
    onDone({ dataUrl: trimmed.toDataURL("image/png"), aspect: trimmed.width / trimmed.height });
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Add your signature" onMouseDown={onCancel}>
      <div className="modal sigpad" onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ margin: "0 0 12px" }}>Add your signature</h3>
        <div className="seg" role="tablist">
          {(["draw", "type", "upload"] as Tab[]).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? "is-on" : ""}
              onClick={() => {
                setTab(t);
                if (t === "draw") setHasInk(false); // the drawing canvas starts fresh
              }}
            >
              {t === "draw" ? "Draw" : t === "type" ? "Type" : "Upload"}
            </button>
          ))}
        </div>

        {tab !== "upload" && (
          <div className="sigpad__inks" aria-label="Ink colour">
            {INKS.map((c) => (
              <button key={c} aria-label={`Ink ${c}`} className={`swatch${ink === c ? " is-on" : ""}`} style={{ background: c }} onClick={() => setInk(c)} />
            ))}
          </div>
        )}

        {tab === "draw" && (
          <>
            <canvas
              ref={drawCanvas}
              className="sigpad__canvas"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                drawing.current = point(e);
              }}
              onPointerMove={(e) => {
                if (!drawing.current) return;
                const ctx = e.currentTarget.getContext("2d")!;
                const p = point(e);
                ctx.strokeStyle = ink;
                ctx.lineWidth = 2.6;
                ctx.beginPath();
                ctx.moveTo(drawing.current.x, drawing.current.y);
                ctx.lineTo(p.x, p.y);
                ctx.stroke();
                drawing.current = p;
                if (!hasInk) setHasInk(true);
              }}
              onPointerUp={() => (drawing.current = null)}
              onPointerCancel={() => (drawing.current = null)}
            />
            <div className="sigpad__row">
              <span className="field__help">Use your mouse, finger or stylus.</span>
              <button className="btn btn-ghost btn-sm" onClick={clear}>
                Clear
              </button>
            </div>
          </>
        )}

        {tab === "type" && (
          <>
            <input className="input" autoFocus placeholder="Your full name" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={60} />
            <div className="sigpad__fonts">
              {SCRIPT_FONTS.map((f) => (
                <button key={f.label} className={`sigpad__font${font === f.css ? " is-on" : ""}`} style={{ fontFamily: f.css, color: ink }} onClick={() => setFont(f.css)}>
                  {typed.trim() || "Your name"}
                </button>
              ))}
            </div>
          </>
        )}

        {tab === "upload" && (
          <>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const img = new Image();
                img.onload = () => setUpload(img);
                img.onerror = () => setError("Couldn't read that image.");
                img.src = URL.createObjectURL(f);
              }}
            />
            <label className="check" style={{ marginTop: 10 }}>
              <input type="checkbox" checked={removeBg} onChange={(e) => setRemoveBg(e.target.checked)} /> Remove white background
            </label>
            {upload && (
              <div className="sigpad__preview">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={upload.src} alt="Uploaded signature" />
              </div>
            )}
          </>
        )}

        {error && <div className="alert alert--error">{error}</div>}
        <div className="modal__actions">
          <button className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={finish}>
            Use signature
          </button>
        </div>
      </div>
    </div>
  );
}

function renderTyped(text: string, font: string, color: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  const size = 96;
  ctx.font = `${size}px ${font}`;
  const w = Math.ceil(ctx.measureText(text).width) + 40;
  c.width = w;
  c.height = Math.ceil(size * 1.6);
  ctx.font = `${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, 20, c.height / 2);
  return c;
}

function renderUpload(img: HTMLImageElement, removeBg: boolean): HTMLCanvasElement {
  const max = 1200;
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0, c.width, c.height);
  if (removeBg) {
    const d = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const lum = 0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2];
      if (lum > 200) d.data[i + 3] = 0;
      else if (lum > 150) d.data[i + 3] = Math.round(((200 - lum) / 50) * d.data[i + 3]);
    }
    ctx.putImageData(d, 0, 0);
  }
  return c;
}

/** Crop to the non-transparent pixels (+ a little padding). */
function trim(src: HTMLCanvasElement): HTMLCanvasElement | null {
  const ctx = src.getContext("2d")!;
  const { width, height } = src;
  const data = ctx.getImageData(0, 0, width, height).data;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 10) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const pad = 6;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(width - 1, x1 + pad);
  y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext("2d")!.drawImage(src, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}
