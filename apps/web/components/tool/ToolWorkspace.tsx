"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, ApiError, JobResult } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { acceptFor, acceptLabel, actionLabel, categoryMeta, getToolBySlug, nextSteps, related, Tool } from "@/lib/catalog";
import { initialValues, missingRequired, OptionValues, specFor, toEngineOptions } from "@/lib/toolOptions";
import { handOff, takeHandoff } from "@/lib/handoff";
import FilePreview, { formatBytes } from "@/components/preview/FilePreview";
import LivePreview, { hasLivePreview } from "@/components/preview/LivePreview";
import ToolIcon from "@/components/site/ToolIcon";
import {
  IconArrowRight,
  IconCheck,
  IconClock,
  IconDown,
  IconDownload,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconUp,
  IconUpload,
} from "@/components/site/Icons";
import OptionField from "./OptionField";
import PdfEditor, { EditorPayload, isEditorTool } from "@/components/editor/PdfEditor";
import { GenData, genDataProblem, genDataToFile, GeneratorFields, GeneratorPreview, initialGenData } from "./GeneratorForm";

/** Tools where every input is the same kind of file, picked together in one go. */
const MULTI_SAME = new Set(["pdf_merge", "video_merge", "audio_merge"]);

type Stage = "upload" | "configure" | "processing" | "done";

interface Result {
  job: JobResult;
  blob: Blob | null;
}

/**
 * The tool page's interactive part, following the flow people know from
 * the big tool sites: 1) one big upload box → 2) settings next to a live
 * preview with one clear action button → 3) a processing screen with real
 * upload progress → 4) a done screen with Download, the result next to the
 * original, and "continue with" suggestions that carry the file over.
 */
export default function ToolWorkspace({ slug }: { slug: string }) {
  const tool = getToolBySlug(slug)!;
  const router = useRouter();
  const { token, balance, openAuth, refreshBalance, signOut } = useAuth();
  const spec = specFor(tool.name);
  const isGenerator = tool.name.endsWith("_generator");
  const isMulti = MULTI_SAME.has(tool.name);
  const isEditor = isEditorTool(tool.name);
  const accept = acceptFor(tool);

  const [stage, setStage] = useState<Stage>(isGenerator ? "configure" : "upload");
  const [files, setFiles] = useState<File[]>([]);
  const [extra, setExtra] = useState<File[]>([]);
  const [values, setValues] = useState<OptionValues>(() => initialValues(tool.name));
  const [extraOptions, setExtraOptions] = useState<Record<string, unknown>>({});
  const [advancedText, setAdvancedText] = useState("");
  const [genData, setGenData] = useState<GenData>(() => initialGenData(tool.name));
  const [progress, setProgress] = useState<{ phase: "upload" | "process"; fraction: number }>({ phase: "upload", fraction: 0 });
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [pendingRun, setPendingRun] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const addInput = useRef<HTMLInputElement>(null);

  // A file handed over from the previous tool's "Continue with…" button.
  useEffect(() => {
    const f = takeHandoff(slug);
    if (f) {
      // Runs once on mount; the handoff store is outside React.
      setFiles([f]);
      setStage("configure");
    }
  }, [slug]);

  const mainFile = files[0] ?? null;
  const extraFiles = isMulti ? files.slice(1) : extra;

  const options = useMemo(() => {
    let advanced: Record<string, unknown> = {};
    try {
      const parsed = advancedText.trim() ? JSON.parse(advancedText) : {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) advanced = parsed;
    } catch {
      /* reported inline */
    }
    return { ...toEngineOptions(tool.name, values), ...extraOptions, ...advanced };
  }, [tool.name, values, extraOptions, advancedText]);

  const advancedInvalid = useMemo(() => {
    if (!advancedText.trim()) return false;
    try {
      const v = JSON.parse(advancedText);
      return !(v && typeof v === "object" && !Array.isArray(v));
    } catch {
      return true;
    }
  }, [advancedText]);

  function addFiles(list: FileList | File[] | null, append: boolean) {
    const incoming = Array.from(list ?? []);
    if (!incoming.length) return;
    const ok = incoming.filter((f) => matchesAccept(f, accept));
    if (!ok.length) {
      setError(`That file type doesn't work with ${tool.label}. Please choose ${acceptLabel(tool)}.`);
      return;
    }
    setError(ok.length < incoming.length ? `Skipped ${incoming.length - ok.length} file(s) of the wrong type.` : null);
    setResult(null);
    setExtraOptions({});
    if (isMulti) setFiles((prev) => (append ? [...prev, ...ok] : ok));
    else setFiles([ok[0]]);
    setStage("configure");
  }

  const validate = (): string | null => {
    if (isGenerator) return genDataProblem(tool.name, genData);
    if (!mainFile) return "Choose a file first.";
    if (isMulti && files.length < 2) return "Add at least one more file to combine.";
    if (advancedInvalid) return "The advanced options box must contain a valid JSON object.";
    if (isEditor) {
      const p = extraOptions as EditorPayload;
      if (tool.name === "pdf_redact") {
        if (!p.redact?.boxes.length && !p.redact?.terms.length) return "Mark at least one area or enter a word to redact.";
      } else if (tool.name === "pdf_fill_form") {
        if (!Object.keys(p.fields ?? {}).length && !p.items?.length) return "Fill in at least one field first.";
      } else if (tool.name === "pdf_sign") {
        if (!p.items?.some((i) => i.type === "image")) return "Add your signature to the page first.";
      } else if (!p.items?.length) {
        return "Make at least one change on the page first.";
      }
    }
    const missing = missingRequired(tool.name, values, extraFiles.length);
    return missing ? `Please fill in: ${missing}` : null;
  };

  const run = useCallback(async () => {
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    if (!token) {
      setPendingRun(true);
      openAuth("login");
      return;
    }
    const input = isGenerator ? genDataToFile(genData) : mainFile!;
    setError(null);
    setStage("processing");
    setProgress({ phase: "upload", fraction: 0 });
    try {
      let job = await api.processToolWithProgress(tool.name, input, token, options, extraFiles, (f) =>
        setProgress({ phase: f >= 1 ? "process" : "upload", fraction: f })
      );
      setProgress({ phase: "process", fraction: 1 });
      if (job.isAsync && (job.status === "pending" || job.status === "processing")) {
        job = await api.pollJob(job.jobId, token);
      }
      if (job.status === "failed") throw new Error(job.error ?? "Processing failed");
      let blob: Blob | null = null;
      if (job.downloadUrl) {
        try {
          const res = await fetch(job.downloadUrl);
          if (res.ok) blob = await res.blob();
        } catch {
          /* preview unavailable — the download link still works */
        }
      }
      setResult({ job, blob });
      setStage("done");
      refreshBalance();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        signOut();
        setPendingRun(true);
        openAuth("login");
        setError("Your session expired — please sign in again.");
      } else if (err instanceof ApiError && err.status === 402) {
        setError(err.message.replace(/User [\w-]+ has/, "you have") + " — top up on the Pricing page.");
      } else {
        setError(cleanError(err instanceof Error ? err.message : "Processing failed"));
      }
      refreshBalance();
      setStage(isGenerator || mainFile ? "configure" : "upload");
    }
    // validate() reads the same state listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, tool.name, options, extraFiles, mainFile, isGenerator, genData, values, files, advancedInvalid]);

  // Continue automatically once someone signs in from the run button.
  useEffect(() => {
    if (pendingRun && token) {
      setPendingRun(false);
      run();
    }
  }, [pendingRun, token, run]);

  const startOver = () => {
    setFiles([]);
    setExtra([]);
    setResult(null);
    setError(null);
    setExtraOptions({});
    setStage(isGenerator ? "configure" : "upload");
  };

  /* ------------------------------------------------------------------ */

  if (!tool.available) return <ComingSoon tool={tool} />;

  const meta = categoryMeta(tool.category);

  if (stage === "upload") {
    return (
      <div className="container">
        <label
          className={`dropzone${dragOver ? " is-over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            addFiles(e.dataTransfer.files, false);
          }}
        >
          <input
            ref={fileInput}
            type="file"
            accept={accept}
            multiple={isMulti}
            style={{ display: "none" }}
            onChange={(e) => {
              addFiles(e.target.files, false);
              e.target.value = "";
            }}
          />
          <span className="dropzone__icon" style={{ background: meta.tint, color: meta.color }}>
            <IconUpload size={30} />
          </span>
          <span className="btn btn-primary btn-lg" role="button">
            {isMulti ? "Choose files" : "Choose file"}
          </span>
          <span className="dropzone__hint">or drop {isMulti ? "files" : "it"} here · {acceptLabel(tool)}</span>
          <span className="dropzone__note">
            <IconClock size={14} /> Files are deleted automatically within 48 hours
          </span>
        </label>
        {error && (
          <div className="alert alert--error" style={{ maxWidth: 780, margin: "12px auto 0" }}>
            {error}
          </div>
        )}
      </div>
    );
  }

  if (stage === "processing") {
    const uploading = progress.phase === "upload";
    return (
      <div className="container">
        <div className="processing" role="status" aria-live="polite">
          <div className="spinner" />
          <h2 style={{ margin: "0 0 4px" }}>{uploading ? "Uploading your file…" : "Working on it…"}</h2>
          <p style={{ color: "var(--text-muted)", margin: 0 }}>
            {uploading
              ? `${Math.round(progress.fraction * 100)}% uploaded`
              : tool.is_async
                ? "This tool takes a little longer — usually under a minute. Keep this page open."
                : "Almost done."}
          </p>
          <div className="progress">
            <div
              className={`progress__bar${uploading ? "" : " is-indeterminate"}`}
              style={{ width: `${Math.max(4, progress.fraction * 100)}%` }}
            />
          </div>
        </div>
      </div>
    );
  }

  if (stage === "done" && result) {
    const filename = friendlyName(tool, mainFile, result.job.filename ?? "result");
    const resultFile = result.blob
      ? new File([result.blob], filename, { type: result.job.contentType || result.blob.type })
      : null;
    const suggestions = nextSteps(result.job.contentType, tool);
    return (
      <div className="container">
        <div className="done-card">
          <span className="done-card__check">
            <IconCheck size={32} strokeWidth={3} />
          </span>
          <h2>Your file is ready</h2>
          <p style={{ color: "var(--text-muted)", margin: 0 }}>
            {resultFile && mainFile && !isGenerator
              ? `${formatBytes(mainFile.size)} → ${formatBytes(resultFile.size)}${
                  resultFile.size < mainFile.size ? ` (${Math.round((1 - resultFile.size / mainFile.size) * 100)}% smaller)` : ""
                }`
              : filename}
            {balance && !balance.unlimited && ` · ${result.job.creditsSpent} credits used`}
          </p>
          <div className="done-actions">
            <DownloadButton result={result} filename={filename} />
            <button className="btn btn-secondary btn-lg" onClick={() => setStage("configure")}>
              {isEditor ? "Keep editing" : "Edit settings"}
            </button>
            <button className="btn btn-ghost btn-lg" onClick={startOver}>
              <IconRefresh size={18} /> Start over
            </button>
          </div>
          <p style={{ fontSize: 13, color: "var(--text-muted)", margin: 0 }}>The download link stays active for 48 hours.</p>
          {warningsOf(result.job).map((w) => (
            <div key={w} className="alert alert--warn" style={{ maxWidth: 640, textAlign: "left" }}>
              {w}
            </div>
          ))}

          <div className="compare">
            {!isGenerator && mainFile && (
              <div className="panel">
                <div className="panel__title">Before</div>
                <FilePreview blob={mainFile} name={mainFile.name} />
              </div>
            )}
            <div className="panel" style={{ borderColor: "var(--accent)" }}>
              <div className="panel__title">After</div>
              {resultFile ? (
                <FilePreview blob={resultFile} name={filename} contentType={result.job.contentType} />
              ) : (
                <p className="field__help">Preview unavailable — use the download button.</p>
              )}
            </div>
          </div>

          {suggestions.length > 0 && resultFile && (
            <div className="next-tools">
              <h3>Continue with this file</h3>
              <div className="tool-grid">
                {suggestions.map((t) => (
                  <button
                    key={t.name}
                    className="tool-card"
                    style={{ textAlign: "left", font: "inherit" }}
                    onClick={() => {
                      handOff(resultFile, t.slug);
                      router.push(`/tools/${t.slug}`);
                    }}
                  >
                    <ToolIcon tool={t} />
                    <span>
                      <h3>{t.label}</h3>
                      <p>Use your result here — no re-upload</p>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  /* ---------------- configure ---------------- */
  const live = mainFile && hasLivePreview(tool.name, mainFile);
  const costText = balance?.unlimited
    ? "Free with your test account"
    : `${tool.base_credits} credits${tool.base_credits ? "" : ""}${balance ? ` · you have ${balance.credits.toLocaleString()}` : ""}`;

  return (
    <div className="container has-mobile-cta">
      <div className="mobile-cta">
        {error && (
          <div className="alert alert--error" style={{ margin: "0 0 8px" }}>
            {error}
          </div>
        )}
        <button className="btn btn-primary btn-lg btn-block" onClick={run}>
          {actionLabel(tool)} <IconArrowRight size={18} />
        </button>
      </div>
      <div className={`workspace${isEditor ? " workspace--editor" : ""}`}>
        <div className="workspace__main">
          {isGenerator ? (
            <div className="panel">
              <div className="panel__title">Preview</div>
              <GeneratorPreview tool={tool.name} data={genData} />
            </div>
          ) : isEditor && mainFile ? (
            <PdfEditor
              key={`${mainFile.name}-${mainFile.size}-${mainFile.lastModified}`}
              tool={tool.name as Parameters<typeof PdfEditor>[0]["tool"]}
              file={mainFile}
              initial={extraOptions as EditorPayload}
              onChange={(p) => setExtraOptions(p as Record<string, unknown>)}
            />
          ) : live ? (
            <LivePreview
              tool={tool.name}
              file={mainFile!}
              extraFiles={extraFiles}
              options={options}
              onOptionsPatch={(p) => setExtraOptions((prev) => ({ ...prev, ...p }))}
            />
          ) : (
            mainFile && (
              <div className="panel">
                <div className="panel__title">Your file</div>
                <FilePreview blob={mainFile} name={mainFile.name} />
                <p className="field__help" style={{ marginTop: 10 }}>
                  This change happens on our servers — you&apos;ll see the result next to your original as soon as it&apos;s done.
                </p>
              </div>
            )
          )}
        </div>

        <aside className="workspace__side">
          {!isGenerator && (
            <div className="panel">
              <div className="panel__title">{isMulti ? `Files (${files.length}) — in this order` : "File"}</div>
              {files.map((f, i) => (
                <div key={`${f.name}-${i}`} className="file-row">
                  <span className="file-row__name" title={f.name}>
                    {isMulti && <strong style={{ marginRight: 6 }}>{i + 1}.</strong>}
                    {f.name}
                  </span>
                  <span className="file-row__size">{formatBytes(f.size)}</span>
                  {isMulti && (
                    <span className="file-row__btns">
                      <button aria-label="Move up" disabled={i === 0} onClick={() => setFiles(move(files, i, i - 1))}>
                        <IconUp size={16} />
                      </button>
                      <button aria-label="Move down" disabled={i === files.length - 1} onClick={() => setFiles(move(files, i, i + 1))}>
                        <IconDown size={16} />
                      </button>
                      <button
                        aria-label="Remove"
                        onClick={() => {
                          const next = files.filter((_, j) => j !== i);
                          setFiles(next);
                          if (!next.length) setStage("upload");
                        }}
                      >
                        <IconTrash size={16} />
                      </button>
                    </span>
                  )}
                </div>
              ))}
              <input
                ref={addInput}
                type="file"
                accept={accept}
                multiple={isMulti}
                style={{ display: "none" }}
                onChange={(e) => {
                  addFiles(e.target.files, isMulti);
                  e.target.value = "";
                }}
              />
              <button className="btn btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={() => addInput.current?.click()}>
                {isMulti ? (
                  <>
                    <IconPlus size={16} /> Add more files
                  </>
                ) : (
                  "Change file"
                )}
              </button>
              {spec.extraFiles && !isMulti && (
                <label className="field" style={{ marginTop: 14, marginBottom: 0 }}>
                  <span className="field__label">
                    {spec.extraFiles.label}
                    {spec.extraFiles.required ? " *" : ""}
                  </span>
                  <input type="file" accept={spec.extraFiles.accept} onChange={(e) => setExtra(Array.from(e.target.files ?? []))} />
                </label>
              )}
            </div>
          )}

          <div className="panel">
            <div className="panel__title">{isGenerator ? "Details" : "Settings"}</div>
            {isGenerator ? (
              <GeneratorFields tool={tool.name} data={genData} onChange={setGenData} />
            ) : (
              <>
                {tool.name === "image_crop" && <p className="field__help">Drag on the image to choose the area to keep.</p>}
                {isEditor && <p className="field__help" style={{ marginTop: 0 }}>Make your changes on the page, then press the button below.</p>}
                {(spec.fields ?? []).length === 0 && tool.name !== "image_crop" && !isEditor && (
                  <p className="field__help" style={{ marginTop: 0 }}>
                    No settings needed — just press the button.
                  </p>
                )}
                {(spec.fields ?? []).map((f) => (
                  <OptionField key={f.key} field={f} value={values[f.key] ?? ""} onChange={(v) => setValues((p) => ({ ...p, [f.key]: v }))} />
                ))}
                <details>
                  <summary className="field__help" style={{ cursor: "pointer" }}>
                    Advanced options
                  </summary>
                  <textarea
                    className="textarea"
                    rows={3}
                    value={advancedText}
                    onChange={(e) => setAdvancedText(e.target.value)}
                    placeholder='Extra JSON options, e.g. {"angle": 180}'
                    style={{ marginTop: 8, fontFamily: "monospace", fontSize: 12, borderColor: advancedInvalid ? "var(--danger)" : undefined }}
                  />
                </details>
              </>
            )}

            <button className="btn btn-primary btn-lg btn-block" style={{ marginTop: 16 }} onClick={run}>
              {actionLabel(tool)} <IconArrowRight size={18} />
            </button>
            <div className="cost-line">
              {token ? <span>{costText}</span> : <span>Sign in to run — new accounts get 25 free credits</span>}
              {!balance?.unlimited && token && (
                <Link href="/pricing" className="link">
                  Get credits
                </Link>
              )}
            </div>
            {error && <div className="alert alert--error">{error}</div>}
          </div>
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function DownloadButton({ result, filename }: { result: Result; filename: string }) {
  const url = useMemo(() => (result.blob ? URL.createObjectURL(result.blob) : null), [result.blob]);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  const href = url ?? result.job.downloadUrl;
  if (!href) return null;
  return (
    <a className="btn btn-primary btn-lg" href={href} download={filename}>
      <IconDownload size={20} /> Download {extOf(filename)}
    </a>
  );
}

function ComingSoon({ tool }: { tool: Tool }) {
  return (
    <div className="container">
      <div className="dropzone" style={{ cursor: "default" }}>
        <span className="badge badge--soon" style={{ fontSize: 14 }}>
          Coming soon
        </span>
        <p style={{ margin: 0, maxWidth: 480, color: "var(--text-muted)" }}>
          {tool.label} isn&apos;t available yet — we&apos;re building it. In the meantime, these tools might help:
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
          {related(tool, 4).map((t) => (
            <Link key={t.name} href={`/tools/${t.slug}`} className="chip">
              {t.label}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * "sample.pdf" + Rotate → "sample-rotate.pdf"; "photo.png" + PNG to JPG →
 * "photo.jpg"; generators → "invoice.pdf". The server names outputs after
 * the tool (e.g. pdf_rotate.pdf), which means nothing to the person
 * downloading it.
 */
function friendlyName(tool: Tool, input: File | null, serverName: string): string {
  const ext = serverName.match(/\.[a-z0-9]+$/i)?.[0] ?? "";
  if (tool.name.endsWith("_generator")) return `${tool.slug.replace(/-generator$/, "")}${ext}`;
  if (!input) return serverName;
  const base = input.name.replace(/\.[^.]+$/, "") || "file";
  if (tool.name.includes("_to_")) return `${base}${ext}`;
  const verb = tool.slug.replace(/^(pdf|image|video|audio)-/, "");
  return `${base}-${verb}${ext}`;
}

function move<T>(arr: T[], from: number, to: number): T[] {
  const next = [...arr];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}

function extOf(name: string) {
  const m = name.match(/\.([a-z0-9]+)$/i);
  return m ? m[1].toUpperCase() : "";
}

function matchesAccept(file: File, accept: string | undefined): boolean {
  if (!accept) return true;
  const name = file.name.toLowerCase();
  const type = (file.type || "").toLowerCase();
  return accept.split(",").some((raw) => {
    const a = raw.trim().toLowerCase();
    if (!a) return false;
    if (a.startsWith(".")) return name.endsWith(a);
    if (a.endsWith("/*")) return type.startsWith(a.slice(0, -1));
    return type === a;
  });
}

/** Notes the engine attached to a successful result (e.g. PDF/A font warnings). */
function warningsOf(job: JobResult): string[] {
  const w = job.meta?.warnings;
  return Array.isArray(w) ? w.filter((x): x is string => typeof x === "string") : [];
}

/** Engine errors can be technical; keep them, but drop stack-trace noise. */
function cleanError(msg: string): string {
  const m = msg.replace(/^Processing failed:\s*/i, "");
  return m.length > 300 ? `${m.slice(0, 300)}…` : m;
}
