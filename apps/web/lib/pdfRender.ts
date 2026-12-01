/**
 * Thin wrapper around pdf.js (pdfjs-dist) for in-browser PDF thumbnails.
 * Loaded lazily (dynamic import) so the ~1MB library only downloads when a
 * PDF is actually previewed, and only ever runs client-side.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      return mod;
    });
  }
  return pdfjsPromise;
}

export class PdfPasswordError extends Error {
  constructor(public wrongPassword: boolean) {
    super(wrongPassword ? "Incorrect password" : "This PDF is password-protected");
  }
}

export async function openPdf(data: ArrayBuffer, password?: string): Promise<PDFDocumentProxy> {
  const pdfjs = await loadPdfJs();
  // pdf.js transfers (detaches) the buffer it's given — pass a copy so the
  // caller can re-open the same bytes (e.g. after a password is entered).
  const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), password });
  try {
    return await task.promise;
  } catch (err) {
    const e = err as { name?: string; code?: number };
    if (e?.name === "PasswordException") {
      // code 2 = INCORRECT_PASSWORD, 1 = NEED_PASSWORD
      throw new PdfPasswordError(e.code === 2);
    }
    throw err;
  }
}

export interface RenderedPageInfo {
  /** Canvas pixel size. */
  width: number;
  height: number;
  /** Canvas pixels per PDF point (1/72"). */
  scale: number;
  /** Unrotated page size in PDF points. */
  pageWidthPts: number;
  pageHeightPts: number;
}

/** Render one 1-based page into `canvas`, fitting `targetWidth` CSS px. */
export async function renderPage(
  doc: PDFDocumentProxy,
  pageNo: number,
  canvas: HTMLCanvasElement,
  targetWidth: number,
  extraRotation = 0
): Promise<RenderedPageInfo> {
  const page = await doc.getPage(pageNo);
  const rotation = (((page.rotate + extraRotation) % 360) + 360) % 360;
  const base = page.getViewport({ scale: 1, rotation });
  const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  const scale = (targetWidth / base.width) * dpr;
  const viewport = page.getViewport({ scale, rotation });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
  canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
  await page.render({ canvas, viewport }).promise;
  const unrotated = page.getViewport({ scale: 1, rotation: 0 });
  return {
    width: canvas.width,
    height: canvas.height,
    scale,
    pageWidthPts: unrotated.width,
    pageHeightPts: unrotated.height,
  };
}
