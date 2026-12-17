/**
 * Static tool catalog for the website. catalog.json is generated from the
 * backend's services/tools_catalog.py (`python -m scripts.export_catalog`;
 * a backend test fails if it goes stale), so every tool gets a pre-rendered
 * page at /tools/<slug>. This module adds the human-facing layer: names of
 * formats, one-line descriptions, categories, accepted upload types and
 * "what next" suggestions.
 */
import raw from "./catalog.json";

export type Category = "pdf" | "image" | "video" | "audio" | "document";

export interface Tool {
  name: string;
  slug: string;
  label: string;
  category: Category;
  base_credits: number;
  is_async: boolean;
  available: boolean;
}

export const TOOLS: Tool[] = raw as Tool[];

const BY_SLUG = new Map(TOOLS.map((t) => [t.slug, t]));
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export const getToolBySlug = (slug: string) => BY_SLUG.get(slug);
export const getTool = (name: string) => BY_NAME.get(name);

/* ------------------------------------------------------------------ */
/* Categories                                                          */
/* ------------------------------------------------------------------ */

export interface CategoryMeta {
  key: Category;
  label: string;
  /** Short noun for tabs/menus. */
  short: string;
  tagline: string;
  color: string;
  tint: string;
  featured: string[];
}

export const CATEGORIES: CategoryMeta[] = [
  {
    key: "pdf",
    label: "PDF Tools",
    short: "PDF",
    tagline: "Merge, split, compress, convert and protect PDFs.",
    color: "#e5383b",
    tint: "#fdecec",
    featured: ["pdf_merge", "pdf_compress", "pdf_split", "pdf_to_jpg", "jpg_to_pdf", "pdf_rotate"],
  },
  {
    key: "image",
    label: "Image Tools",
    short: "Image",
    tagline: "Remove backgrounds, resize, compress and convert images.",
    color: "#2b9348",
    tint: "#e8f6ec",
    featured: ["image_bg_remove", "image_compress", "image_resize", "png_to_jpg", "heic_to_jpg", "image_crop"],
  },
  {
    key: "video",
    label: "Video Tools",
    short: "Video",
    tagline: "Trim, compress, convert and watermark videos.",
    color: "#7b2cbf",
    tint: "#f3ebfb",
    featured: ["video_compress", "video_trim", "mp4_to_mp3", "video_to_gif", "video_mute", "mov_to_mp4"],
  },
  {
    key: "audio",
    label: "Audio Tools",
    short: "Audio",
    tagline: "Convert, trim, compress and merge audio files.",
    color: "#1d6fd1",
    tint: "#e8f1fc",
    featured: ["audio_convert", "audio_trim", "wav_to_mp3", "m4a_to_mp3", "audio_compress", "audio_merge"],
  },
  {
    key: "document",
    label: "Document Tools",
    short: "Documents",
    tagline: "Word, Excel, PowerPoint and more — to and from PDF.",
    color: "#0e7490",
    tint: "#e6f4f7",
    featured: ["pdf_to_word", "word_to_pdf", "excel_to_pdf", "ppt_to_pdf", "html_to_pdf", "csv_to_xlsx"],
  },
];

export const categoryMeta = (c: Category) => CATEGORIES.find((m) => m.key === c)!;

export const toolsIn = (c: Category) => TOOLS.filter((t) => t.category === c);

/** Shown first on the homepage — the tools people search for most. */
export const POPULAR = [
  "pdf_merge", "pdf_compress", "pdf_to_word", "word_to_pdf", "pdf_to_jpg", "jpg_to_pdf",
  "image_bg_remove", "image_compress", "pdf_split", "png_to_jpg", "heic_to_jpg", "image_resize",
  "video_compress", "mp4_to_mp3", "video_trim", "pdf_rotate", "pdf_protect", "excel_to_pdf",
]
  .map(getTool)
  .filter((t): t is Tool => !!t);

/* ------------------------------------------------------------------ */
/* Formats                                                             */
/* ------------------------------------------------------------------ */

interface FormatInfo {
  label: string;
  accept: string;
}

const F = (label: string, accept: string): FormatInfo => ({ label, accept });

/** Source/target format words used in tool names (the part either side of "_to_"). */
export const FORMATS: Record<string, FormatInfo> = {
  pdf: F("PDF", "application/pdf,.pdf"),
  word: F("Word", ".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword"),
  docx: F("DOCX", ".docx"),
  doc: F("DOC", ".doc"),
  excel: F("Excel", ".xlsx,.xls"),
  xlsx: F("XLSX", ".xlsx"),
  xls: F("XLS", ".xls"),
  ppt: F("PowerPoint", ".pptx,.ppt"),
  pptx: F("PPTX", ".pptx"),
  odt: F("ODT", ".odt"),
  ods: F("ODS", ".ods"),
  odp: F("ODP", ".odp"),
  rtf: F("RTF", ".rtf"),
  txt: F("TXT", ".txt,text/plain"),
  text: F("Text", ".txt,text/plain"),
  csv: F("CSV", ".csv,text/csv"),
  html: F("HTML", ".html,.htm,text/html"),
  markdown: F("Markdown", ".md,.markdown"),
  epub: F("EPUB", ".epub"),
  image: F("Image", "image/*"),
  jpg: F("JPG", "image/jpeg,.jpg,.jpeg"),
  png: F("PNG", "image/png,.png"),
  webp: F("WebP", "image/webp,.webp"),
  gif: F("GIF", "image/gif,.gif"),
  bmp: F("BMP", "image/bmp,.bmp"),
  tiff: F("TIFF", "image/tiff,.tif,.tiff"),
  ico: F("ICO", ".ico,image/x-icon"),
  avif: F("AVIF", "image/avif,.avif"),
  heic: F("HEIC", ".heic,.heif,image/heic,image/heif"),
  svg: F("SVG", "image/svg+xml,.svg"),
  video: F("Video", "video/*"),
  mp4: F("MP4", "video/mp4,.mp4"),
  webm: F("WebM", "video/webm,.webm"),
  mkv: F("MKV", ".mkv,video/x-matroska"),
  mov: F("MOV", ".mov,video/quicktime"),
  avi: F("AVI", ".avi,video/x-msvideo"),
  flv: F("FLV", ".flv,video/x-flv"),
  wmv: F("WMV", ".wmv,video/x-ms-wmv"),
  ts: F("TS", ".ts,video/mp2t"),
  m4v: F("M4V", ".m4v,video/x-m4v"),
  mp3: F("MP3", "audio/mpeg,.mp3"),
  wav: F("WAV", "audio/wav,.wav"),
  flac: F("FLAC", "audio/flac,.flac"),
  ogg: F("OGG", "audio/ogg,.ogg,.oga"),
  m4a: F("M4A", "audio/mp4,.m4a"),
  opus: F("Opus", ".opus,audio/opus"),
  aac: F("AAC", ".aac,audio/aac"),
  wma: F("WMA", ".wma,audio/x-ms-wma"),
  aiff: F("AIFF", ".aiff,.aif,audio/aiff"),
};

/** ["png", "jpg"] for png_to_jpg; null for named tools like pdf_merge. */
export function formatPair(t: Tool): [string, string] | null {
  const parts = t.name.split("_to_");
  if (parts.length !== 2) return null;
  const [from, to] = parts;
  return FORMATS[from] && FORMATS[to] ? [from, to] : null;
}

const fmt = (key: string) => FORMATS[key]?.label ?? key.toUpperCase();

/** Which files the upload box accepts. Undefined = anything. */
export function acceptFor(t: Tool): string | undefined {
  const pair = formatPair(t);
  if (pair) return FORMATS[pair[0]].accept;
  if (t.name.startsWith("invoice_") || t.name.startsWith("certificate_") || t.name.startsWith("report_")) {
    return ".json,application/json";
  }
  switch (t.category) {
    case "pdf":
      return FORMATS.pdf.accept;
    case "image":
      return "image/*,.heic,.heif,.svg,.avif,.ico,.tif,.tiff";
    case "video":
      return "video/*,.mkv,.flv,.wmv,.ts,.m4v";
    case "audio":
      return "audio/*,.opus,.wma,.aiff,.aif,.flac";
    default:
      return undefined;
  }
}

/** Human list of accepted types for the upload box, e.g. "PDF". */
export function acceptLabel(t: Tool): string {
  const pair = formatPair(t);
  if (pair) return fmt(pair[0]) + " files";
  const map: Record<Category, string> = {
    pdf: "PDF files",
    image: "JPG, PNG, WebP, GIF, HEIC and more",
    video: "MP4, MOV, WebM, MKV, AVI and more",
    audio: "MP3, WAV, M4A, FLAC, OGG and more",
    document: "Documents",
  };
  return map[t.category];
}

/* ------------------------------------------------------------------ */
/* Copy                                                                */
/* ------------------------------------------------------------------ */

const DESCRIPTIONS: Record<string, string> = {
  pdf_merge: "Combine several PDFs into one document, in the order you choose.",
  pdf_split: "Split a PDF into separate files — by page range or one file per page.",
  pdf_extract_pages: "Pull out just the pages you need into a new PDF.",
  pdf_watermark: "Stamp text like CONFIDENTIAL or DRAFT across every page.",
  pdf_rotate: "Turn pages that were scanned sideways or upside down.",
  pdf_crop: "Trim the white margins off every page.",
  pdf_add_page_numbers: "Number your pages automatically, starting from any number.",
  pdf_protect: "Lock a PDF with a password so only the right people can open it.",
  pdf_unlock: "Remove the password from a PDF you're allowed to open.",
  pdf_sign: "Draw, type or upload your signature and place it on a PDF.",
  pdf_redact: "Permanently black out sensitive text in a PDF.",
  pdf_repair: "Fix a damaged PDF that won't open properly.",
  pdf_compress: "Shrink a PDF's file size so it's easier to email and upload.",
  pdf_organize: "Reorder the pages of a PDF.",
  pdf_to_pdfa: "Convert a PDF to PDF/A for long-term archiving.",
  pdf_edit: "Edit text and images inside a PDF.",
  pdf_annotate: "Highlight, comment and draw on a PDF.",
  pdf_fill_form: "Fill in PDF forms online.",
  ocr_extract: "Make a scanned PDF searchable by recognising its text (OCR).",
  invoice_generator: "Create a clean, professional invoice PDF in a minute.",
  certificate_generator: "Make a printable certificate of completion or award.",
  report_generator: "Turn headings and text into a neatly laid-out PDF report.",
  pdf_compare: "Spot the text differences between two versions of a PDF.",
  pdf_to_text: "Extract all the text from a PDF into a plain text file.",
  text_to_pdf: "Turn a plain text file into a PDF.",
  pdf_to_word: "Turn a PDF into an editable Word document.",
  word_to_pdf: "Convert Word documents to PDF that look the same everywhere.",
  excel_to_pdf: "Convert Excel spreadsheets to PDF.",
  ppt_to_pdf: "Convert PowerPoint presentations to PDF.",
  html_to_pdf: "Save a web page or HTML file as a PDF.",
  markdown_to_pdf: "Turn Markdown into a nicely formatted PDF.",
  image_convert: "Convert images between JPG, PNG, WebP, GIF, AVIF and more.",
  image_resize: "Change an image's width and height in pixels.",
  image_compress: "Make images smaller in file size while keeping them sharp.",
  image_crop: "Cut out just the part of the picture you want.",
  image_to_pdf: "Turn a photo or scan into a PDF.",
  image_bg_remove: "Remove the background from a photo automatically.",
  image_watermark: "Add your name or brand as a watermark on a photo.",
  image_rotate: "Rotate an image by any angle.",
  heic_to_jpg: "Convert iPhone HEIC photos to JPG that open everywhere.",
  svg_to_png: "Turn SVG graphics into PNG images.",
  webp_convert: "Convert WebP images to other formats.",
  video_compress: "Make videos smaller so they're quicker to share on WhatsApp and email.",
  video_convert: "Convert videos between MP4, MOV, WebM, MKV and more.",
  video_trim: "Cut the start or end off a video.",
  video_to_gif: "Turn a short video clip into an animated GIF.",
  video_extract_audio: "Pull the soundtrack out of a video as MP3.",
  video_merge: "Join several video clips into one.",
  video_resize: "Change a video's resolution, e.g. to 720p.",
  video_watermark: "Add text like your name or brand onto a video.",
  video_mute: "Remove all sound from a video.",
  subtitle_burn: "Burn .srt subtitles permanently into a video.",
  audio_convert: "Convert audio between MP3, WAV, M4A, FLAC, OGG and more.",
  audio_compress: "Make audio files smaller by lowering the bitrate.",
  audio_trim: "Cut the part of an audio file you want to keep.",
  audio_merge: "Join several audio files into one track.",
  audio_normalize: "Even out the volume so quiet recordings are easier to hear.",
  audio_to_text: "Transcribe speech in an audio file to text.",
};

export function describe(t: Tool): string {
  if (DESCRIPTIONS[t.name]) return DESCRIPTIONS[t.name];
  const pair = formatPair(t);
  if (pair) {
    const [a, b] = pair.map(fmt);
    if (t.category === "video" && pair[1] === "mp3") return `Extract the audio from ${a} videos as MP3.`;
    return `Convert ${a} to ${b} online — fast, free to try, no software to install.`;
  }
  return `${t.label} online.`;
}

/** Verb for the main button, e.g. "Convert to JPG", "Merge PDFs". */
export function actionLabel(t: Tool): string {
  const pair = formatPair(t);
  if (pair) return `Convert to ${fmt(pair[1])}`;
  const verbs: Record<string, string> = {
    pdf_merge: "Merge PDFs",
    pdf_split: "Split PDF",
    pdf_compress: "Compress PDF",
    pdf_protect: "Protect PDF",
    pdf_unlock: "Unlock PDF",
    image_bg_remove: "Remove background",
    image_compress: "Compress image",
    video_compress: "Compress video",
    video_merge: "Merge videos",
    audio_merge: "Merge audio",
    invoice_generator: "Create invoice",
    certificate_generator: "Create certificate",
    report_generator: "Create report",
    pdf_edit: "Save changes",
    pdf_annotate: "Save annotations",
    pdf_sign: "Sign & download",
    pdf_fill_form: "Save filled form",
    pdf_redact: "Redact permanently",
    pdf_to_pdfa: "Convert to PDF/A",
    audio_to_text: "Transcribe",
  };
  return verbs[t.name] ?? t.label;
}

/* ------------------------------------------------------------------ */
/* Suggestions                                                         */
/* ------------------------------------------------------------------ */

/** Other tools in the same family, for the "Related tools" strip. */
export function related(t: Tool, n = 6): Tool[] {
  const meta = categoryMeta(t.category);
  const pair = formatPair(t);
  const pool = toolsIn(t.category).filter((x) => x.name !== t.name && x.available);
  const score = (x: Tool) => {
    let s = 0;
    if (meta.featured.includes(x.name)) s += 3;
    const p = formatPair(x);
    if (pair && p && (p[0] === pair[0] || p[1] === pair[1] || p[0] === pair[1])) s += 2;
    if (!p) s += 1;
    return s;
  };
  return [...pool].sort((a, b) => score(b) - score(a)).slice(0, n);
}

/** "Continue with…" suggestions after a result of this content type. */
export function nextSteps(contentType: string | undefined, current: Tool): Tool[] {
  const ct = (contentType || "").toLowerCase();
  let names: string[];
  if (ct.includes("pdf")) names = ["pdf_compress", "pdf_merge", "pdf_watermark", "pdf_protect", "pdf_to_word", "pdf_to_jpg"];
  else if (ct.startsWith("image/")) names = ["image_compress", "image_resize", "image_bg_remove", "image_to_pdf", "image_crop", "png_to_jpg"];
  else if (ct.startsWith("video/")) names = ["video_compress", "video_trim", "mp4_to_mp3", "video_to_gif", "video_watermark"];
  else if (ct.startsWith("audio/")) names = ["audio_trim", "audio_compress", "audio_normalize", "audio_convert", "audio_merge"];
  else if (ct.includes("word") || ct.includes("document")) names = ["word_to_pdf", "docx_to_txt", "docx_to_odt"];
  else names = categoryMeta(current.category).featured;
  return names
    .filter((n) => n !== current.name)
    .map(getTool)
    .filter((x): x is Tool => !!x && x.available)
    .slice(0, 4);
}

/** Case-insensitive, any-order word search across label, name and formats. */
export function searchTools(query: string, limit = 50): Tool[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored = TOOLS.map((t) => {
    const hay = `${t.label} ${t.name.replace(/_/g, " ")} ${t.category} ${describe(t)}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) return null;
    const label = t.label.toLowerCase();
    let s = 0;
    if (label.startsWith(words[0])) s += 4;
    if (words.every((w) => label.includes(w))) s += 3;
    if (POPULAR.includes(t)) s += 2;
    if (!t.available) s -= 5;
    return { t, s };
  }).filter((x): x is { t: Tool; s: number } => !!x);
  return scored.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.t);
}
