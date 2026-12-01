"use client";

import { useEffect, useMemo, useState } from "react";
import { api, JobResult, ToolCategory, ToolSummary } from "@/lib/api";
import {
  acceptFor,
  initialValues,
  missingRequired,
  OptionField,
  OptionValues,
  specFor,
  toEngineOptions,
} from "@/lib/toolOptions";
import FilePreview from "@/components/preview/FilePreview";
import LivePreview, { hasLivePreview, hasLivePreviewKind } from "@/components/preview/LivePreview";

const CATEGORIES: { key: ToolCategory; label: string; icon: string }[] = [
  { key: "pdf", label: "PDF", icon: "📕" },
  { key: "image", label: "Image", icon: "🖼️" },
  { key: "video", label: "Video", icon: "🎬" },
  { key: "audio", label: "Audio", icon: "🎵" },
  { key: "document", label: "Document", icon: "📄" },
];

const STEPS = ["Choose a tool", "Add your file", "Adjust & preview", "Download"] as const;
type Step = 1 | 2 | 3 | 4;

interface Props {
  token: string | null;
  onRun?: (toolName: string, result: JobResult) => void;
}

interface ResultState {
  job: JobResult;
  blob: Blob | null;
}

/**
 * Guided tool workspace: 1) choose a tool → 2) add a file (with a
 * thumbnail) → 3) adjust settings with a live preview → 4) see the real
 * result next to the original and download it. Tools still come from the
 * API catalog (GET /api/tools), so a tool added server-side shows up here
 * automatically; lib/toolOptions.ts supplies the per-tool controls and
 * components/preview/* the previews.
 */
export default function ToolRouter({ token, onRun }: Props) {
  const [step, setStep] = useState<Step>(1);
  const [category, setCategory] = useState<ToolCategory>("pdf");
  const [allTools, setAllTools] = useState<ToolSummary[]>([]);
  const [query, setQuery] = useState("");
  const [tool, setTool] = useState<ToolSummary | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [extraFiles, setExtraFiles] = useState<File[]>([]);
  const [values, setValues] = useState<OptionValues>({});
  const [extraOptions, setExtraOptions] = useState<Record<string, unknown>>({});
  const [advancedText, setAdvancedText] = useState("");

  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ResultState | null>(null);

  useEffect(() => {
    api.listTools().then((res) => setAllTools(res.tools));
  }, []);

  const visibleTools = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      // Every word must appear somewhere, in any order — "trim video" finds "Trim / Cut Video".
      return allTools.filter((t) => {
        const hay = `${t.label} ${t.name.replace(/_/g, " ")} ${t.category}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    }
    return allTools.filter((t) => t.category === category);
  }, [allTools, category, query]);

  const spec = tool ? specFor(tool.name) : {};

  const options = useMemo(() => {
    if (!tool) return {};
    let advanced: Record<string, unknown> = {};
    try {
      const parsed = advancedText.trim() ? JSON.parse(advancedText) : {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) advanced = parsed;
    } catch {
      /* invalid JSON is reported next to the box; ignore it here */
    }
    return { ...toEngineOptions(tool.name, values), ...extraOptions, ...advanced };
  }, [tool, values, extraOptions, advancedText]);

  const advancedInvalid = useMemo(() => {
    if (!advancedText.trim()) return false;
    try {
      const v = JSON.parse(advancedText);
      return !(v && typeof v === "object" && !Array.isArray(v));
    } catch {
      return true;
    }
  }, [advancedText]);

  function chooseTool(t: ToolSummary) {
    const changed = t.name !== tool?.name;
    setTool(t);
    if (changed) {
      setValues(initialValues(t.name));
      setExtraOptions({});
      setAdvancedText("");
      setExtraFiles([]);
      // Keep the file only if the new tool accepts the same kind of input.
      if (file && !fileMatches(file, acceptFor(t.name))) setFile(null);
    }
    setResult(null);
    setError(null);
    setStep(2);
  }

  function chooseFile(f: File | null) {
    setFile(f);
    setExtraOptions({}); // e.g. a crop box drawn on the previous image
    setResult(null);
    setError(null);
  }

  async function run() {
    if (!token || !tool || !file) return;
    const missing = missingRequired(tool.name, values, extraFiles.length);
    if (missing) {
      setError(`Please fill in: ${missing}`);
      return;
    }
    if (advancedInvalid) {
      setError("The advanced options box must contain a valid JSON object.");
      return;
    }
    setBusy(true);
    setError(null);
    setStatusText("Uploading and processing…");
    try {
      let job = await api.processTool(tool.name, file, token, options, extraFiles);
      if (job.isAsync && (job.status === "pending" || job.status === "processing")) {
        setStatusText("Processing in the background — this tool can take a minute…");
        job = await api.pollJob(job.jobId, token);
      }
      if (job.status === "failed") throw new Error(job.error ?? "Processing failed");

      let blob: Blob | null = null;
      if (job.downloadUrl) {
        setStatusText("Fetching your result…");
        try {
          const res = await fetch(job.downloadUrl);
          if (res.ok) blob = await res.blob();
        } catch {
          /* preview unavailable — the download link still works */
        }
      }
      setResult({ job, blob });
      setStep(4);
      onRun?.(tool.name, job);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Processing failed");
    } finally {
      setBusy(false);
      setStatusText(null);
    }
  }

  const canOpen = (s: Step) =>
    s === 1 || (s === 2 && !!tool) || (s === 3 && !!tool && !!file) || (s === 4 && !!result);

  return (
    <div>
      <Stepper step={step} canOpen={canOpen} onOpen={setStep} />

      {/* ---------------- Step 1: choose a tool ---------------- */}
      {step === 1 && (
        <section>
          <input
            type="search"
            placeholder="Search tools — e.g. “compress”, “png to jpg”, “merge pdf”"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={styles.search}
            aria-label="Search tools"
          />
          {!query && (
            <div style={styles.tabs} role="tablist">
              {CATEGORIES.map((c) => (
                <button
                  key={c.key}
                  role="tab"
                  aria-selected={category === c.key}
                  onClick={() => setCategory(c.key)}
                  style={{
                    ...styles.tab,
                    background: category === c.key ? "var(--accent)" : "var(--surface-2)",
                    color: category === c.key ? "var(--surface)" : "var(--text)",
                  }}
                >
                  {c.icon} {c.label}
                </button>
              ))}
            </div>
          )}
          <p style={styles.lead}>
            {query ? `${visibleTools.length} matching tool${visibleTools.length === 1 ? "" : "s"}` : "Pick what you want to do:"}
          </p>
          <div style={styles.toolGrid}>
            {visibleTools.map((t) => (
              <button
                key={t.name}
                onClick={() => chooseTool(t)}
                style={{ ...styles.toolCard, borderColor: tool?.name === t.name ? "var(--accent)" : "var(--border)" }}
              >
                <div style={{ fontWeight: 600 }}>{t.label}</div>
                <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                  {t.base_credits} credits{t.is_async ? " · takes a little longer" : ""}
                  {hasLivePreviewForTool(t.name) ? " · live preview" : ""}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* ---------------- Step 2: add a file ---------------- */}
      {step === 2 && tool && (
        <section style={styles.stepBody}>
          <ToolBanner tool={tool} onChange={() => setStep(1)} />
          <DropZone accept={acceptFor(tool.name)} file={file} onFile={chooseFile} />

          {file && (
            <div style={styles.thumbRow}>
              <div style={styles.thumb}>
                <FilePreview blob={file} name={file.name} compact maxHeight={180} />
              </div>
            </div>
          )}

          {spec.extraFiles && (
            <label style={styles.field}>
              <span style={styles.fieldLabel}>
                {spec.extraFiles.label}
                {spec.extraFiles.required ? " *" : ""}
              </span>
              <input
                type="file"
                multiple={!spec.extraFiles.accept?.includes(".srt")}
                accept={spec.extraFiles.accept}
                onChange={(e) => setExtraFiles(Array.from(e.target.files ?? []))}
              />
              {extraFiles.length > 0 && (
                <span style={styles.help}>{extraFiles.map((f) => f.name).join(", ")}</span>
              )}
            </label>
          )}

          <div style={styles.nav}>
            <button onClick={() => setStep(1)} style={styles.secondary}>
              ← Back
            </button>
            <button
              disabled={!file || (spec.extraFiles?.required && extraFiles.length === 0)}
              onClick={() => setStep(3)}
              style={styles.primary}
            >
              Next: adjust &amp; preview →
            </button>
          </div>
        </section>
      )}

      {/* ---------------- Step 3: adjust & preview ---------------- */}
      {step === 3 && tool && file && (
        <section style={styles.stepBody}>
          <ToolBanner tool={tool} onChange={() => setStep(1)} />
          <div style={styles.workspace}>
            <div style={styles.controls}>
              <div style={styles.fileChip}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>📎 {file.name}</span>
                <button onClick={() => setStep(2)} style={styles.linkButton}>
                  change
                </button>
              </div>

              {(spec.fields ?? []).length === 0 && tool.name !== "image_crop" && (
                <p style={styles.help}>This tool has no settings — just run it.</p>
              )}
              {tool.name === "image_crop" && (
                <p style={styles.help}>Drag on the image in the preview to choose the area to keep.</p>
              )}
              {(spec.fields ?? []).map((f) => (
                <Field
                  key={f.key}
                  field={f}
                  value={values[f.key] ?? ""}
                  onChange={(v) => setValues((prev) => ({ ...prev, [f.key]: v }))}
                />
              ))}

              <details style={{ marginTop: 4 }}>
                <summary style={styles.help}>Advanced options (JSON)</summary>
                <textarea
                  value={advancedText}
                  onChange={(e) => setAdvancedText(e.target.value)}
                  placeholder='e.g. {"angle": 180}'
                  rows={3}
                  style={{ ...styles.textarea, borderColor: advancedInvalid ? "var(--danger)" : "var(--border)" }}
                />
                <span style={styles.help}>Sent: {JSON.stringify(options)}</span>
              </details>

              <div style={styles.runBox}>
                <button disabled={!token || busy} onClick={run} style={{ ...styles.primary, width: "100%" }}>
                  {busy ? "Processing…" : token ? `Run ${tool.label}` : "Sign in to run"}
                </button>
                <span style={styles.help}>
                  Costs {tool.base_credits} credits (more for files over 50 MB).
                  {!token && " Sign in at the top of the page first."}
                </span>
                {statusText && <span style={styles.status}>{statusText}</span>}
                {error && <span style={styles.error}>{error}</span>}
              </div>
            </div>

            <div style={styles.previewCol}>
              {hasLivePreview(tool.name, file) ? (
                <LivePreview
                  tool={tool.name}
                  file={file}
                  extraFiles={extraFiles}
                  options={options}
                  onOptionsPatch={(p) => setExtraOptions((prev) => ({ ...prev, ...p }))}
                />
              ) : (
                <div style={styles.panel}>
                  <div style={styles.panelTitle}>Your file</div>
                  <FilePreview blob={file} name={file.name} />
                  <p style={styles.help}>
                    This change happens on our servers, so there&apos;s no live preview — you&apos;ll see the result next to
                    your original as soon as it&apos;s done.
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* ---------------- Step 4: result ---------------- */}
      {step === 4 && tool && file && result && (
        <section style={styles.stepBody}>
          <div style={styles.success}>✅ Done! Here&apos;s your result next to the original.</div>
          <div style={styles.beforeAfter}>
            <div style={styles.panel}>
              <div style={styles.panelTitle}>Before</div>
              <FilePreview blob={file} name={file.name} />
            </div>
            <div style={{ ...styles.panel, borderColor: "var(--accent)" }}>
              <div style={styles.panelTitle}>After</div>
              {result.blob ? (
                <FilePreview blob={result.blob} name={result.job.filename} contentType={result.job.contentType} />
              ) : (
                <p style={styles.help}>Preview unavailable — use the download button.</p>
              )}
            </div>
          </div>
          {result.blob && result.blob.size > 0 && (
            <p style={styles.help}>
              Size: {fmt(file.size)} → {fmt(result.blob.size)}
              {result.blob.size < file.size ? ` (${Math.round((1 - result.blob.size / file.size) * 100)}% smaller)` : ""}
              {" · "}Credits used: {result.job.creditsSpent}
            </p>
          )}
          <div style={styles.nav}>
            {result.job.downloadUrl && (
              <a href={result.job.downloadUrl} download={result.job.filename ?? undefined} style={styles.primaryLink}>
                ⬇ Download {result.job.filename ?? "result"}
              </a>
            )}
            <button onClick={() => setStep(3)} style={styles.secondary}>
              Adjust &amp; run again
            </button>
            <button
              onClick={() => {
                chooseFile(null);
                setStep(2);
              }}
              style={styles.secondary}
            >
              Use another file
            </button>
            <button onClick={() => setStep(1)} style={styles.secondary}>
              Choose another tool
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- */

function hasLivePreviewForTool(name: string): boolean {
  // For the catalog badge — the real check (in step 3) uses the actual file type.
  return ["image", "pdf", "video", "audio"].some((k) => hasLivePreviewKind(name, k));
}

function fileMatches(file: File, accept: string | undefined): boolean {
  if (!accept) return true;
  return accept.split(",").some((a) => {
    a = a.trim().toLowerCase();
    if (a.startsWith(".")) return file.name.toLowerCase().endsWith(a);
    if (a.endsWith("/*")) return file.type.startsWith(a.slice(0, -1));
    return file.type === a;
  });
}

function fmt(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function Stepper({ step, canOpen, onOpen }: { step: Step; canOpen: (s: Step) => boolean; onOpen: (s: Step) => void }) {
  return (
    <ol style={styles.stepper} aria-label="Progress">
      {STEPS.map((label, i) => {
        const s = (i + 1) as Step;
        const active = s === step;
        const done = s < step;
        return (
          <li key={label} style={{ flex: 1 }}>
            <button
              disabled={!canOpen(s) || active}
              onClick={() => onOpen(s)}
              aria-current={active ? "step" : undefined}
              style={{
                ...styles.stepButton,
                borderColor: active ? "var(--accent)" : "var(--border)",
                opacity: canOpen(s) || active ? 1 : 0.45,
              }}
            >
              <span
                style={{
                  ...styles.stepNum,
                  background: active || done ? "var(--accent)" : "var(--surface-2)",
                  color: active || done ? "var(--surface)" : "var(--text-muted)",
                }}
              >
                {done ? "✓" : s}
              </span>
              <span style={{ fontWeight: active ? 700 : 500 }}>{label}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function ToolBanner({ tool, onChange }: { tool: ToolSummary; onChange: () => void }) {
  return (
    <div style={styles.banner}>
      <div>
        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>Tool</div>
        <div style={{ fontWeight: 700, fontSize: 16 }}>{tool.label}</div>
      </div>
      <button onClick={onChange} style={styles.linkButton}>
        Change tool
      </button>
    </div>
  );
}

function DropZone({ accept, file, onFile }: { accept?: string; file: File | null; onFile: (f: File | null) => void }) {
  const [over, setOver] = useState(false);
  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files?.[0];
        if (f) onFile(f);
      }}
      style={{
        ...styles.dropzone,
        borderColor: over ? "var(--accent)" : "var(--border)",
        background: over ? "rgba(255,122,61,.08)" : "var(--surface)",
      }}
    >
      <input
        type="file"
        accept={accept}
        style={{ display: "none" }}
        onChange={(e) => onFile(e.target.files?.[0] ?? null)}
      />
      <div style={{ fontSize: 36 }}>⬆️</div>
      <div style={{ fontWeight: 600 }}>{file ? "Drop a different file, or click to replace" : "Drop your file here, or click to choose"}</div>
      {accept && <div style={{ fontSize: 12, color: "var(--text-muted)" }}>Accepted: {describeAccept(accept)}</div>}
    </label>
  );
}

function describeAccept(accept: string): string {
  return accept
    .split(",")
    .map((a) => a.trim())
    .map((a) => (a.endsWith("/*") ? `any ${a.split("/")[0]}` : a === "application/pdf" ? "PDF" : a.replace(/^\./, "").toUpperCase()))
    .filter((v, i, arr) => arr.indexOf(v) === i && !(v === "PDF" && i > 0))
    .join(", ");
}

function Field({ field, value, onChange }: { field: OptionField; value: string; onChange: (v: string) => void }) {
  const label = (
    <span style={styles.fieldLabel}>
      {field.label}
      {field.required ? " *" : ""}
    </span>
  );
  let input: React.ReactNode;
  if (field.type === "select") {
    input = (
      <select value={value} onChange={(e) => onChange(e.target.value)} style={styles.input}>
        {field.choices?.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
    );
  } else if (field.type === "number" && field.min != null && field.max != null) {
    // Bounded numbers get a slider + box, so the live preview updates as you drag.
    input = (
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input
          type="range"
          min={field.min}
          max={field.max}
          step={field.step ?? 1}
          value={value === "" ? String(field.default ?? field.min) : value}
          onChange={(e) => onChange(e.target.value)}
          style={{ flex: 1 }}
        />
        <input
          type="number"
          min={field.min}
          max={field.max}
          step={field.step ?? 1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          style={{ ...styles.input, width: 80 }}
        />
      </div>
    );
  } else {
    input = (
      <input
        type={field.type === "number" ? "number" : field.type === "password" ? "password" : "text"}
        value={value}
        min={field.min}
        max={field.max}
        step={field.step}
        placeholder={field.placeholder}
        onChange={(e) => onChange(e.target.value)}
        style={styles.input}
        autoComplete={field.type === "password" ? "new-password" : undefined}
      />
    );
  }
  return (
    <label style={styles.field}>
      {label}
      {input}
      {field.help && <span style={styles.help}>{field.help}</span>}
    </label>
  );
}

const styles: Record<string, React.CSSProperties> = {
  stepper: { listStyle: "none", padding: 0, margin: "0 0 20px", display: "flex", gap: 8, flexWrap: "wrap" },
  stepButton: {
    width: "100%",
    minWidth: 150,
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "10px 12px",
    borderRadius: "var(--radius)",
    border: "1px solid var(--border)",
    background: "var(--surface)",
    color: "var(--text)",
    textAlign: "left",
    fontSize: 14,
  },
  stepNum: {
    width: 26,
    height: 26,
    borderRadius: "50%",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 13,
    fontWeight: 700,
    flexShrink: 0,
  },
  search: {
    width: "100%",
    padding: "12px 14px",
    borderRadius: "var(--radius)",
    border: "1px solid var(--border)",
    background: "var(--surface)",
    color: "var(--text)",
    fontSize: 15,
    marginBottom: 12,
  },
  tabs: { display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" },
  tab: { padding: "8px 16px", borderRadius: 999, border: "1px solid var(--border)", fontWeight: 600 },
  lead: { color: "var(--text-muted)", fontSize: 13, margin: "4px 0 10px" },
  toolGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 10 },
  toolCard: {
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius)",
    padding: 14,
    textAlign: "left",
    color: "var(--text)",
  },
  stepBody: { display: "flex", flexDirection: "column", gap: 14 },
  banner: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "10px 14px",
    borderRadius: "var(--radius)",
    background: "var(--surface-2)",
  },
  dropzone: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 6,
    padding: "36px 16px",
    border: "2px dashed var(--border)",
    borderRadius: "var(--radius)",
    cursor: "pointer",
    textAlign: "center",
  },
  thumbRow: { display: "flex", gap: 12 },
  thumb: {
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius)",
    padding: 12,
    width: "100%",
    maxWidth: 420,
  },
  // Flex-wrap rather than a fixed 2-column grid: settings sit beside the preview on desktop and stack above it on phones.
  workspace: { display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-start" },
  controls: {
    flex: "1 1 260px",
    maxWidth: 360,
    display: "flex",
    flexDirection: "column",
    gap: 12,
    padding: 14,
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius)",
  },
  previewCol: { flex: "999 1 340px", minWidth: 0 },
  fileChip: {
    display: "flex",
    justifyContent: "space-between",
    gap: 8,
    fontSize: 13,
    padding: "8px 10px",
    borderRadius: 8,
    background: "var(--surface-2)",
  },
  field: { display: "flex", flexDirection: "column", gap: 6 },
  fieldLabel: { fontSize: 13, fontWeight: 600 },
  input: {
    padding: "8px 10px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--surface-2)",
    color: "var(--text)",
    fontSize: 14,
  },
  textarea: {
    width: "100%",
    fontFamily: "monospace",
    fontSize: 12,
    padding: 8,
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--surface-2)",
    color: "var(--text)",
    resize: "vertical",
    marginTop: 6,
  },
  help: { fontSize: 12, color: "var(--text-muted)" },
  runBox: { display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--border)", paddingTop: 12 },
  status: { fontSize: 13, color: "var(--accent-2)" },
  error: { fontSize: 13, color: "var(--danger)" },
  nav: { display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" },
  primary: {
    padding: "10px 20px",
    borderRadius: 8,
    border: "none",
    background: "var(--accent)",
    color: "var(--surface)",
    fontWeight: 700,
    fontSize: 14,
  },
  primaryLink: {
    padding: "10px 20px",
    borderRadius: 8,
    background: "var(--accent)",
    color: "var(--surface)",
    fontWeight: 700,
    fontSize: 14,
    textDecoration: "none",
  },
  secondary: {
    padding: "10px 16px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "transparent",
    color: "var(--text)",
    fontSize: 14,
  },
  linkButton: { background: "none", border: "none", color: "var(--accent)", fontSize: 13, padding: 0, textDecoration: "underline" },
  panel: { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: 12, minWidth: 0 },
  panelTitle: { fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, color: "var(--text-muted)", marginBottom: 8 },
  beforeAfter: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 },
  success: { padding: "10px 14px", borderRadius: "var(--radius)", background: "rgba(74,222,128,.12)", color: "var(--success)", fontWeight: 600 },
};
