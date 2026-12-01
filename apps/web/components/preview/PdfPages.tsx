"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { openPdf, PdfPasswordError, renderPage, RenderedPageInfo } from "@/lib/pdfRender";

/** Which page of which source document to draw in a tile. */
export interface PageRef {
  /** Index into `sources`. */
  doc: number;
  /** 1-based page number. */
  page: number;
  /** Small label under the tile, e.g. "Page 3" or "File 2 · p1". */
  label?: string;
  /** Faded out (e.g. a page that extract_pages will drop). */
  dimmed?: boolean;
  /** Coloured outline (e.g. split groups). */
  outline?: string;
}

export type PageOverlay = (ctx: CanvasRenderingContext2D, info: RenderedPageInfo, ref: PageRef, index: number) => void;

interface Props {
  /** One or more PDFs (merge previews several). */
  sources: ArrayBuffer[];
  /**
   * Tiles to draw, in order. Called once the documents are open, with
   * each source's page count — lets the caller decide which pages to show
   * (e.g. a reordered list) without opening the PDF itself.
   */
  pages?: (pageCounts: number[]) => PageRef[];
  rotation?: number;
  overlay?: PageOverlay;
  thumbWidth?: number;
  maxTiles?: number;
  /** Password for a protected PDF (pdf_unlock preview). */
  password?: string;
  onPageCounts?: (counts: number[]) => void;
}

/**
 * Renders PDF pages as a grid of thumbnails with pdf.js, entirely in the
 * browser. Re-renders whenever rotation/overlay/page selection change, which
 * is what makes the PDF tools' previews "live".
 */
export default function PdfPages({
  sources,
  pages,
  rotation = 0,
  overlay,
  thumbWidth = 150,
  maxTiles = 12,
  password,
  onPageCounts,
}: Props) {
  const [docs, setDocs] = useState<PDFDocumentProxy[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState<null | "need" | "wrong">(null);

  useEffect(() => {
    let cancelled = false;
    const opened: PDFDocumentProxy[] = [];
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when the input documents change
    setDocs(null);
    setError(null);
    setLocked(null);
    (async () => {
      try {
        for (const src of sources) opened.push(await openPdf(src, password || undefined));
        if (cancelled) return;
        setDocs(opened);
        onPageCounts?.(opened.map((d) => d.numPages));
      } catch (err) {
        if (cancelled) return;
        if (err instanceof PdfPasswordError) setLocked(err.wrongPassword ? "wrong" : "need");
        else setError("Couldn't read this PDF for preview.");
      }
    })();
    return () => {
      cancelled = true;
      for (const d of opened) void d.loadingTask.destroy();
    };
    // onPageCounts deliberately excluded: callers pass inline callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, password]);

  if (locked) {
    return (
      <div style={styles.note}>
        🔒 {locked === "wrong" ? "That password doesn't open this PDF." : "This PDF is password-protected."}
        {" "}Enter its password in the settings to preview it.
      </div>
    );
  }
  if (error) return <div style={styles.note}>{error}</div>;
  if (!docs) return <div style={styles.note}>Loading preview…</div>;

  const counts = docs.map((d) => d.numPages);
  const allRefs = pages
    ? pages(counts)
    : Array.from({ length: counts[0] ?? 0 }, (_, i) => ({ doc: 0, page: i + 1, label: `Page ${i + 1}` }));
  const refs = allRefs.slice(0, maxTiles);
  const hidden = allRefs.length - refs.length;

  if (refs.length === 0) return <div style={styles.note}>No pages match these settings.</div>;

  return (
    <div>
      <div style={styles.grid}>
        {refs.map((ref, i) => (
          <PageTile
            key={`${ref.doc}-${ref.page}-${i}`}
            doc={docs[ref.doc]}
            pageRef={ref}
            index={i}
            rotation={rotation}
            overlay={overlay}
            width={thumbWidth}
          />
        ))}
      </div>
      {hidden > 0 && (
        <div style={{ ...styles.note, padding: "8px 0 0" }}>+ {hidden} more page{hidden === 1 ? "" : "s"}</div>
      )}
    </div>
  );
}

function PageTile({
  doc,
  pageRef,
  index,
  rotation,
  overlay,
  width,
}: {
  doc: PDFDocumentProxy;
  pageRef: PageRef;
  index: number;
  rotation: number;
  overlay?: PageOverlay;
  width: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || pageRef.page < 1 || pageRef.page > doc.numPages) return;
    let cancelled = false;
    renderPage(doc, pageRef.page, canvas, width, rotation)
      .then((info) => {
        if (cancelled || !overlay) return;
        const ctx = canvas.getContext("2d");
        if (ctx) overlay(ctx, info, pageRef, index);
      })
      .catch(() => {
        /* a re-render superseded this one — ignore */
      });
    return () => {
      cancelled = true;
    };
  }, [doc, pageRef, index, rotation, overlay, width]);

  const outOfRange = pageRef.page < 1 || pageRef.page > doc.numPages;

  return (
    <figure style={{ margin: 0, opacity: pageRef.dimmed ? 0.3 : 1, transition: "opacity .2s" }}>
      <div
        style={{
          ...styles.tile,
          minHeight: width * 1.2,
          outline: pageRef.outline ? `3px solid ${pageRef.outline}` : undefined,
        }}
      >
        {outOfRange ? (
          <span style={{ color: "var(--danger)", fontSize: 12, padding: 8 }}>Page {pageRef.page} doesn&apos;t exist</span>
        ) : (
          <canvas ref={canvasRef} style={{ display: "block", maxWidth: "100%" }} />
        )}
      </div>
      {pageRef.label && <figcaption style={styles.caption}>{pageRef.label}</figcaption>}
    </figure>
  );
}

const styles: Record<string, React.CSSProperties> = {
  grid: { display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start" },
  tile: {
    background: "#fff",
    borderRadius: 4,
    boxShadow: "0 2px 8px rgba(0,0,0,.4)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  caption: { fontSize: 11, color: "var(--text-muted)", textAlign: "center", marginTop: 4 },
  note: { color: "var(--text-muted)", fontSize: 13, padding: 16 },
};
