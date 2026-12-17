/**
 * Per-tool option controls for the tool pages (components/tool/ToolWorkspace.tsx).
 *
 * Each entry mirrors exactly what the backend engine reads from `options`
 * (apps/api/services/engines/*.py) — same keys, same defaults — so a
 * control here always maps 1:1 onto a real engine parameter. Tools not
 * listed take no options (e.g. the named format pairs like png_to_jpg,
 * whose target format is fixed by the catalog's engine_op). The "Advanced
 * options" box on the tool page still lets anyone pass anything extra.
 */

export type FieldType = "number" | "text" | "password" | "select" | "pages" | "order";

export interface OptionField {
  key: string;
  label: string;
  type: FieldType;
  /** Value sent when the user doesn't touch it. Omitted → key not sent unless filled in. */
  default?: string | number;
  min?: number;
  max?: number;
  step?: number;
  choices?: { value: string; label: string }[];
  placeholder?: string;
  help?: string;
  required?: boolean;
}

export interface ToolOptionSpec {
  fields?: OptionField[];
  /** Label for the "extra files" picker, for tools that combine inputs. */
  extraFiles?: { label: string; accept?: string; required: boolean };
  /** `accept` attribute for the main file picker. */
  accept?: string;
}

const IMAGE_FORMATS = ["jpg", "png", "webp", "gif", "bmp", "tiff", "ico", "avif"];
const VIDEO_FORMATS = ["mp4", "webm", "mkv", "mov", "avi", "flv", "wmv", "ts", "m4v"];
const AUDIO_FORMATS = ["mp3", "wav", "flac", "ogg", "m4a", "opus", "aac", "wma", "aiff"];

const asChoices = (xs: string[]) => xs.map((x) => ({ value: x, label: x.toUpperCase() }));

const IMAGE_ACCEPT = "image/*,.heic,.heif,.svg,.avif,.ico,.tif,.tiff";
const PDF_ACCEPT = "application/pdf,.pdf";

const TRIM_FIELDS: OptionField[] = [
  { key: "start", label: "Start at (seconds)", type: "number", default: 0, min: 0, step: 0.1 },
  {
    key: "duration",
    label: "Length (seconds)",
    type: "number",
    min: 0,
    step: 0.1,
    placeholder: "to the end",
    help: "Leave empty to keep everything after the start point.",
  },
];

export const TOOL_OPTIONS: Record<string, ToolOptionSpec> = {
  // ---- PDF ----
  pdf_merge: {
    accept: PDF_ACCEPT,
    extraFiles: { label: "PDFs to append (in order)", accept: PDF_ACCEPT, required: true },
  },
  pdf_compare: {
    accept: PDF_ACCEPT,
    extraFiles: { label: "Second PDF to compare against", accept: PDF_ACCEPT, required: true },
  },
  pdf_split: {
    accept: PDF_ACCEPT,
    fields: [
      {
        key: "page_ranges",
        label: "Page ranges",
        type: "pages",
        placeholder: "e.g. 1-2,3-4 (empty = one file per page)",
      },
    ],
  },
  pdf_extract_pages: {
    accept: PDF_ACCEPT,
    fields: [{ key: "pages", label: "Pages to keep", type: "pages", placeholder: "e.g. 1,3,5-7", required: true }],
  },
  pdf_watermark: {
    accept: PDF_ACCEPT,
    fields: [{ key: "text", label: "Watermark text", type: "text", default: "TweakHub" }],
  },
  pdf_rotate: {
    accept: PDF_ACCEPT,
    fields: [
      {
        key: "angle",
        label: "Rotate by",
        type: "select",
        default: "90",
        choices: [
          { value: "90", label: "90° clockwise" },
          { value: "180", label: "180°" },
          { value: "270", label: "90° anticlockwise" },
        ],
      },
    ],
  },
  pdf_crop: {
    accept: PDF_ACCEPT,
    fields: [
      { key: "margin_percent", label: "Trim from each edge (%)", type: "number", default: 10, min: 0, max: 49, step: 1 },
    ],
  },
  pdf_add_page_numbers: {
    accept: PDF_ACCEPT,
    fields: [{ key: "start", label: "First page number", type: "number", default: 1, min: 0, step: 1 }],
  },
  pdf_protect: {
    accept: PDF_ACCEPT,
    fields: [{ key: "password", label: "Password to set", type: "password", required: true }],
  },
  pdf_unlock: {
    accept: PDF_ACCEPT,
    fields: [{ key: "password", label: "Current password", type: "password", required: true }],
  },
  pdf_organize: {
    accept: PDF_ACCEPT,
    fields: [
      { key: "order", label: "New page order", type: "order", placeholder: "e.g. 3,1,2", required: true },
    ],
  },
  pdf_to_jpg: { accept: PDF_ACCEPT },
  pdf_to_png: { accept: PDF_ACCEPT },
  pdf_to_tiff: { accept: PDF_ACCEPT },
  pdf_to_text: { accept: PDF_ACCEPT },
  pdf_repair: { accept: PDF_ACCEPT },
  pdf_compress: { accept: PDF_ACCEPT },
  pdf_to_pdfa: { accept: PDF_ACCEPT },
  // The editor tools (pdf_edit, pdf_annotate, pdf_sign, pdf_fill_form,
  // pdf_redact) have no sidebar fields — everything is set in the editor
  // itself (components/editor/PdfEditor.tsx).
  pdf_to_excel: {
    accept: PDF_ACCEPT,
    fields: [
      {
        key: "mode",
        label: "Layout",
        type: "select",
        default: "sheets",
        choices: [
          { value: "sheets", label: "One sheet per table" },
          { value: "single_sheet", label: "All tables on one sheet" },
        ],
      },
    ],
  },
  pdf_to_ppt: {
    accept: PDF_ACCEPT,
    fields: [
      {
        key: "mode",
        label: "Slides",
        type: "select",
        default: "editable",
        choices: [
          { value: "editable", label: "Editable text" },
          { value: "image", label: "Exact picture of each page" },
        ],
        help: "Editable keeps the text as PowerPoint text boxes you can change. Exact picture looks identical but can't be edited.",
      },
    ],
  },

  // ---- Image ----
  image_convert: {
    accept: IMAGE_ACCEPT,
    fields: [
      { key: "target_format", label: "Convert to", type: "select", default: "png", choices: asChoices(IMAGE_FORMATS) },
    ],
  },
  image_resize: {
    accept: IMAGE_ACCEPT,
    fields: [
      { key: "width", label: "Width (px)", type: "number", min: 1, step: 1, placeholder: "auto" },
      { key: "height", label: "Height (px)", type: "number", min: 1, step: 1, placeholder: "auto" },
    ],
  },
  image_compress: {
    accept: IMAGE_ACCEPT,
    fields: [{ key: "quality", label: "Quality", type: "number", default: 60, min: 1, max: 95, step: 1 }],
  },
  image_crop: { accept: IMAGE_ACCEPT },
  image_watermark: {
    accept: IMAGE_ACCEPT,
    fields: [{ key: "text", label: "Watermark text", type: "text", default: "TweakHub" }],
  },
  image_rotate: {
    accept: IMAGE_ACCEPT,
    fields: [{ key: "angle", label: "Rotate clockwise (°)", type: "number", default: 90, min: -360, max: 360, step: 1 }],
  },
  image_bg_remove: { accept: IMAGE_ACCEPT },

  // ---- Video ----
  video_convert: {
    accept: "video/*",
    fields: [
      { key: "target_format", label: "Convert to", type: "select", default: "webm", choices: asChoices(VIDEO_FORMATS) },
    ],
  },
  video_trim: { accept: "video/*", fields: TRIM_FIELDS },
  video_resize: {
    accept: "video/*",
    fields: [
      { key: "width", label: "Width (px)", type: "number", default: 1280, step: 2, help: "-2 = keep aspect ratio" },
      { key: "height", label: "Height (px)", type: "number", default: -2, step: 2, help: "-2 = keep aspect ratio" },
    ],
  },
  video_watermark: {
    accept: "video/*",
    fields: [{ key: "text", label: "Watermark text", type: "text", default: "TweakHub" }],
  },
  video_merge: {
    accept: "video/*",
    extraFiles: { label: "Videos to append (in order)", accept: "video/*", required: true },
  },
  subtitle_burn: {
    accept: "video/*",
    extraFiles: { label: "Subtitle file (.srt)", accept: ".srt", required: true },
  },
  video_compress: { accept: "video/*" },
  video_mute: { accept: "video/*" },
  video_extract_audio: { accept: "video/*" },

  // ---- Audio ----
  audio_convert: {
    accept: "audio/*",
    fields: [
      { key: "target_format", label: "Convert to", type: "select", default: "mp3", choices: asChoices(AUDIO_FORMATS) },
    ],
  },
  audio_compress: {
    accept: "audio/*",
    fields: [
      {
        key: "bitrate",
        label: "Bitrate",
        type: "select",
        default: "96k",
        choices: ["64k", "96k", "128k", "192k", "256k"].map((b) => ({ value: b, label: b.replace("k", " kbps") })),
      },
    ],
  },
  audio_trim: { accept: "audio/*", fields: TRIM_FIELDS },
  audio_merge: {
    accept: "audio/*",
    extraFiles: { label: "Audio files to append (in order)", accept: "audio/*", required: true },
  },
  audio_normalize: { accept: "audio/*" },
  audio_to_text: {
    accept: "audio/*,video/*",
    fields: [
      {
        key: "format",
        label: "Download as",
        type: "select",
        default: "txt",
        choices: [
          { value: "txt", label: "Text (.txt)" },
          { value: "srt", label: "Subtitles (.srt)" },
          { value: "vtt", label: "Web subtitles (.vtt)" },
        ],
      },
      {
        key: "language",
        label: "Spoken language",
        type: "select",
        default: "auto",
        // Whisper's own language list — isiZulu, isiXhosa, Sesotho and
        // Setswana aren't in it, so they're not offered.
        choices: [
          { value: "auto", label: "Detect automatically" },
          { value: "en", label: "English" },
          { value: "af", label: "Afrikaans" },
          { value: "sw", label: "Swahili" },
          { value: "yo", label: "Yoruba" },
          { value: "ha", label: "Hausa" },
          { value: "sn", label: "Shona" },
          { value: "so", label: "Somali" },
          { value: "am", label: "Amharic" },
          { value: "ln", label: "Lingala" },
          { value: "fr", label: "French" },
          { value: "pt", label: "Portuguese" },
          { value: "ar", label: "Arabic" },
          { value: "es", label: "Spanish" },
          { value: "de", label: "German" },
        ],
      },
    ],
  },
};

export function specFor(toolName: string): ToolOptionSpec {
  return TOOL_OPTIONS[toolName] ?? {};
}

export type OptionValues = Record<string, string>;

/** Initial (string) form values for a tool's controls. */
export function initialValues(toolName: string): OptionValues {
  const values: OptionValues = {};
  for (const f of specFor(toolName).fields ?? []) {
    values[f.key] = f.default != null ? String(f.default) : "";
  }
  return values;
}

/**
 * Convert form values into the JSON `options` the backend expects:
 * numbers become numbers, empty fields are omitted (so the engine's own
 * default applies), `order` becomes a list of ints, `angle` from a select
 * becomes a number.
 */
export function toEngineOptions(toolName: string, values: OptionValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of specFor(toolName).fields ?? []) {
    const raw = (values[f.key] ?? "").trim();
    if (raw === "") continue;
    if (f.type === "number" || (f.type === "select" && f.key === "angle")) {
      const n = Number(raw);
      if (!Number.isNaN(n)) out[f.key] = n;
    } else if (f.type === "order") {
      out[f.key] = raw
        .split(/[,\s]+/)
        .filter(Boolean)
        .map((x) => parseInt(x, 10))
        .filter((n) => !Number.isNaN(n));
    } else {
      out[f.key] = raw;
    }
  }
  return out;
}

/** First missing required field's label, or null. */
export function missingRequired(toolName: string, values: OptionValues, extraCount: number): string | null {
  const spec = specFor(toolName);
  for (const f of spec.fields ?? []) {
    if (f.required && !(values[f.key] ?? "").trim()) return f.label;
  }
  if (spec.extraFiles?.required && extraCount === 0) return spec.extraFiles.label;
  return null;
}

/** "1,3,5-7" → [1,3,5,6,7] (1-based), clamped to pageCount. Mirrors pdf_manipulate._parse_page_spec. */
export function parsePageSpec(spec: string, pageCount: number): number[] {
  // Same semantics as the backend: order as given, duplicates kept, a
  // reversed range like "5-3" selects nothing.
  const pages: number[] = [];
  for (const part of spec.split(",").map((s) => s.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const a = parseInt(m[1], 10);
      const b = parseInt(m[2], 10);
      for (let p = a; p <= b; p++) if (p >= 1 && p <= pageCount) pages.push(p);
    } else {
      const p = parseInt(part, 10);
      if (p >= 1 && p <= pageCount) pages.push(p);
    }
  }
  return pages;
}
