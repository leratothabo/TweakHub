/**
 * In-memory handoff of a result file to the next tool ("Continue with
 * Compress PDF" on the done screen) so people don't have to download and
 * re-upload. Lives in module scope, which survives Next.js client-side
 * navigation; a full page reload simply starts the next tool empty.
 */
let pending: { file: File; to: string } | null = null;

export function handOff(file: File, toSlug: string) {
  pending = { file, to: toSlug };
}

/** Returns the handed-off file if it was meant for this tool (once). */
export function takeHandoff(slug: string): File | null {
  if (pending && pending.to === slug) {
    const f = pending.file;
    pending = null;
    return f;
  }
  return null;
}
