"use client";

import { useEffect, useMemo, useState } from "react";
import PdfPages from "./PdfPages";

export type PreviewKind = "image" | "pdf" | "video" | "audio" | "text" | "other";

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|mkv|ogv)$/i;
const AUDIO_EXT = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/i;
const TEXT_EXT = /\.(txt|csv|md|html?|json|srt|xml)$/i;

/** Best guess at how a browser can show this file. */
export function previewKind(type: string | undefined, name: string | undefined): PreviewKind {
  const t = (type || "").toLowerCase();
  const n = name || "";
  if (t === "application/pdf" || /\.pdf$/i.test(n)) return "pdf";
  // TIFF/HEIC report image/* but most browsers can't draw them.
  if ((t.startsWith("image/") && !/tiff|heic|heif/.test(t)) || IMAGE_EXT.test(n)) return "image";
  if (t.startsWith("video/") || VIDEO_EXT.test(n)) return "video";
  if (t.startsWith("audio/") || AUDIO_EXT.test(n)) return "audio";
  if (t.startsWith("text/") || t === "application/json" || TEXT_EXT.test(n)) return "text";
  return "other";
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

interface Props {
  /** A local file (upload) or a fetched result blob. */
  blob: Blob;
  name?: string;
  /** Overrides blob.type (results come back with an explicit content type). */
  contentType?: string;
  compact?: boolean;
  maxHeight?: number;
}

/** Read-only preview of any file the browser can display; a file card otherwise. */
export default function FilePreview({ blob, name, contentType, compact = false, maxHeight = 360 }: Props) {
  const type = contentType || blob.type;
  const kind = previewKind(type, name);
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  const [pdfData, setPdfData] = useState<ArrayBuffer[] | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset per blob
    setBroken(false);
    if (kind === "pdf") blob.arrayBuffer().then((b) => setPdfData([b]));
    if (kind === "text") blob.slice(0, 4000).text().then(setText);
  }, [blob, kind]);

  const meta = (
    <div style={styles.meta}>
      {name && <span style={styles.name}>{name}</span>}
      <span>{formatBytes(blob.size)}</span>
    </div>
  );

  let body: React.ReactNode;
  if (broken || kind === "other") {
    body = (
      <div style={styles.card}>
        <div style={{ fontSize: 32 }}>📄</div>
        <div style={{ fontSize: 13 }}>{extOf(name, type)} file</div>
        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>No in-browser preview for this format</div>
      </div>
    );
  } else if (kind === "image") {
    body = (
      // eslint-disable-next-line @next/next/no-img-element -- blob: URL, next/image can't optimise it
      <img
        src={url}
        alt={name || "preview"}
        onError={() => setBroken(true)}
        style={{ maxWidth: "100%", maxHeight, display: "block", margin: "0 auto", ...checker }}
      />
    );
  } else if (kind === "video") {
    body = (
      <video src={url} controls onError={() => setBroken(true)} style={{ maxWidth: "100%", maxHeight, display: "block" }} />
    );
  } else if (kind === "audio") {
    body = <audio src={url} controls onError={() => setBroken(true)} style={{ width: "100%" }} />;
  } else if (kind === "pdf") {
    body = pdfData ? (
      <PdfPages sources={pdfData} thumbWidth={compact ? 90 : 140} maxTiles={compact ? 3 : 8} />
    ) : (
      <div style={styles.card}>Loading…</div>
    );
  } else {
    body = <pre style={{ ...styles.text, maxHeight }}>{text ?? "Loading…"}</pre>;
  }

  return (
    <div>
      {body}
      {meta}
    </div>
  );
}

function extOf(name?: string, type?: string): string {
  const fromName = name?.match(/\.([a-z0-9]+)$/i)?.[1];
  if (fromName) return fromName.toUpperCase();
  const fromType = type?.split("/")[1];
  return (fromType || "Unknown").toUpperCase();
}

/** Checkerboard behind images so transparency (e.g. background removal) is visible. */
const checker: React.CSSProperties = {
  backgroundImage:
    "linear-gradient(45deg,#2a2f3c 25%,transparent 25%),linear-gradient(-45deg,#2a2f3c 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#2a2f3c 75%),linear-gradient(-45deg,transparent 75%,#2a2f3c 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0,0 8px,8px -8px,-8px 0",
};

const styles: Record<string, React.CSSProperties> = {
  meta: { display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12, color: "var(--text-muted)", marginTop: 8 },
  name: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  card: {
    padding: 24,
    borderRadius: 8,
    background: "var(--surface-2)",
    textAlign: "center",
    display: "flex",
    flexDirection: "column",
    gap: 6,
    alignItems: "center",
  },
  text: {
    margin: 0,
    padding: 12,
    borderRadius: 8,
    background: "var(--surface-2)",
    fontSize: 12,
    overflow: "auto",
    whiteSpace: "pre-wrap",
  },
};

export { checker as checkerboardStyle };
