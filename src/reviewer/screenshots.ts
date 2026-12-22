// J-109 (ADR-0026): the screenshots of the run that proved a job. ADR-0024 has every browser test run upload them as
// the `ui-screenshots` artifact; this reads that artifact from the run named in the job's evidence, with the token it
// is given (the factory workflow's own, for a public product), and unzips it by code with no dependency, keeping only
// the PNGs. A missing or expired artifact, or a refused download, is a refusal, never an empty pass.
// Tests: tests/J-109/screenshots.test.ts.
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import type { Screenshot } from "./design-review.ts";

export const SCREENSHOT_REFUSALS = {
  badRunLink: "bad_run_link",
  noArtifact: "no_artifact",
  artifactExpired: "artifact_expired",
  noAccess: "no_access",
  badArchive: "bad_archive",
} as const;
export type ScreenshotRefusal = (typeof SCREENSHOT_REFUSALS)[keyof typeof SCREENSHOT_REFUSALS];

export const ARTIFACT_NAME = "ui-screenshots";
export const MAX_ENTRIES = 200;
export const MAX_UNPACKED_BYTES = 64 * 1024 * 1024;
/** The archive's index (central directory) is read whole; with jobs, MAX_ENTRIES and MAX_UNPACKED_BYTES apply only to
 * the entries kept (kit SPEC E11: index, then retrieval). */
export const MAX_INDEX_ENTRIES = 10_000;
const RUN_LINK = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/actions\/runs\/([0-9]+)(?:\/job\/[0-9]+)?$/;
const API = "https://api.github.com/";

type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ status: number; ok: boolean; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>;
type Refused = { ok: false; reason: ScreenshotRefusal; detail: string };
const refuse = (reason: ScreenshotRefusal, detail: string): Refused => ({ ok: false, reason, detail });
export class ArchiveError extends Error {}

/** True when a path is in a folder Playwright named for the job: one whose name starts with "<job>-". */
export function inJobFolder(name: string, job: string): boolean {
  return name.split("/").slice(0, -1).some((dir) => dir.startsWith(`${job}-`));
}

/**
 * The PNG files of a ZIP archive, by their path in it. Throws ArchiveError on anything it cannot read safely. With
 * keep, only the PNGs it accepts are unpacked, and the caps count only those; the index is capped at MAX_INDEX_ENTRIES.
 * pngs counts every PNG the index lists, kept or not.
 */
export function unzipPngs(archive: Uint8Array, keep?: (name: string) => boolean): Screenshot[] & { pngs?: number } {
  return unzipWanted(archive, (n) => n.toLowerCase().endsWith(".png") && !n.endsWith("/"), keep);
}

/** The named files of a ZIP archive, by their path in it, under the same caps and checks as unzipPngs. */
export function unzipFiles(archive: Uint8Array, names: readonly string[]): Screenshot[] {
  const wanted = new Set(names);
  return [...unzipWanted(archive, (n) => wanted.has(n), (n) => wanted.has(n))];
}

function unzipWanted(archive: Uint8Array, wanted: (name: string) => boolean, keep?: (name: string) => boolean): Screenshot[] & { pngs?: number } {
  const b = Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new ArchiveError("no end of central directory");
  const count = b.readUInt16LE(end + 10);
  const cdSize = b.readUInt32LE(end + 12);
  const cdOffset = b.readUInt32LE(end + 16);
  if (keep === undefined && count > MAX_ENTRIES) throw new ArchiveError(`more than ${MAX_ENTRIES} entries`);
  if (count > MAX_INDEX_ENTRIES) throw new ArchiveError(`more than ${MAX_INDEX_ENTRIES} entries in its index`);
  if (cdOffset + cdSize > end) throw new ArchiveError("the central directory is outside the archive");
  const entries: { name: string; method: number; packed: number; size: number; local: number }[] = [];
  let total = 0;
  let pngs = 0;
  for (let p = cdOffset, i = 0; i < count; i++) {
    if (p + 46 > end || b.readUInt32LE(p) !== 0x02014b50) throw new ArchiveError("a bad central directory entry");
    const method = b.readUInt16LE(p + 10);
    const packed = b.readUInt32LE(p + 20);
    const size = b.readUInt32LE(p + 24);
    const nameLen = b.readUInt16LE(p + 28);
    const extra = b.readUInt16LE(p + 30);
    const comment = b.readUInt16LE(p + 32);
    const local = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extra + comment;
    const png = wanted(name);
    if (png) pngs++;
    if (keep !== undefined) {
      if (!png || !keep(name)) continue;
      if (entries.length + 1 > MAX_ENTRIES) throw new ArchiveError(`more than ${MAX_ENTRIES} entries to unpack`);
    }
    total += size;
    if (total > MAX_UNPACKED_BYTES) throw new ArchiveError(`the files unpack to more than ${MAX_UNPACKED_BYTES} bytes`);
    entries.push({ name, method, packed, size, local });
  }
  const out: Screenshot[] & { pngs?: number } = [];
  out.pngs = pngs;
  for (const e of entries) {
    if (!wanted(e.name)) continue;
    if (e.local + 30 > b.length || b.readUInt32LE(e.local) !== 0x04034b50) throw new ArchiveError(`a bad local header for ${e.name}`);
    const start = e.local + 30 + b.readUInt16LE(e.local + 26) + b.readUInt16LE(e.local + 28);
    if (start + e.packed > b.length) throw new ArchiveError(`${e.name} runs past the archive`);
    const data = b.subarray(start, start + e.packed);
    let bytes: Buffer;
    if (e.method === 0) bytes = Buffer.from(data);
    else if (e.method === 8) {
      try {
        bytes = inflateRawSync(data, { maxOutputLength: Math.max(1, e.size) });
      } catch {
        throw new ArchiveError(`${e.name} does not inflate to its stated size`);
      }
    } else throw new ArchiveError(`${e.name} uses compression method ${e.method}`);
    if (bytes.length !== e.size) throw new ArchiveError(`${e.name} is not its stated size`);
    out.push({ name: e.name, bytes: new Uint8Array(bytes) });
  }
  return out;
}

/**
 * A job's own screenshots: those in a folder whose name starts with "<job>-" (Playwright names a test's folder after
 * its file: tests/J-5/result.spec.ts -> test-results/J-5-result-...), in path order, without byte-identical copies.
 */
export function jobScreenshots(screenshots: readonly Screenshot[], job: string): Screenshot[] {
  const seen = new Set<string>();
  const out: Screenshot[] = [];
  const own = screenshots.filter((s) => inJobFolder(s.name, job));
  for (const s of own.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const key = createHash("sha256").update(s.bytes).digest("hex");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

// ---- J-121 (ADR-0038; kit SPEC E11): an index of a job's screenshots from the archive's central directory ----

/** One line of a design reviewer's index: one distinct screenshot (byte-identical copies merged), not its bytes. */
export interface IndexedScreenshot { name: string; job: string; bytes: number; copies: number }

/**
 * The distinct PNG screenshots of the given jobs in an archive, read from its central directory alone: nothing is
 * unpacked. Only PNGs in a test-results/ folder named for one of the jobs (Playwright's per-test folders, inJobFolder)
 * count; byte-identical copies, by CRC-32 and size, are one line, named by the first in name order of the copies of
 * the earliest job in jobs that has one, with that job. In name order. Throws ArchiveError for an unreadable index or one over MAX_INDEX_ENTRIES.
 */
export function screenshotIndex(archive: Uint8Array, jobs: readonly string[]): IndexedScreenshot[] {
  const b = Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new ArchiveError("no end of central directory");
  const count = b.readUInt16LE(end + 10);
  const cdSize = b.readUInt32LE(end + 12);
  const cdOffset = b.readUInt32LE(end + 16);
  if (count > MAX_INDEX_ENTRIES) throw new ArchiveError(`more than ${MAX_INDEX_ENTRIES} entries in its index`);
  if (cdOffset + cdSize > end) throw new ArchiveError("the central directory is outside the archive");
  const found: { name: string; job: string; key: string; size: number }[] = [];
  for (let p = cdOffset, i = 0; i < count; i++) {
    if (p + 46 > end || b.readUInt32LE(p) !== 0x02014b50) throw new ArchiveError("a bad central directory entry");
    const crc = b.readUInt32LE(p + 16);
    const size = b.readUInt32LE(p + 24);
    const nameLen = b.readUInt16LE(p + 28);
    const name = b.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
    if (!name.startsWith("test-results/") || !name.toLowerCase().endsWith(".png")) continue;
    const job = jobs.find((j) => inJobFolder(name, j));
    if (job !== undefined) found.push({ name, job, key: `${crc}:${size}`, size });
  }
  const byName = (x: { name: string }, y: { name: string }) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0);
  const groups = new Map<string, typeof found>();
  for (const f of found) groups.set(f.key, [...(groups.get(f.key) ?? []), f]);
  const out: IndexedScreenshot[] = [];
  for (const copies of groups.values()) {
    // Named by a copy of the earliest of the given jobs that has one (the job under review comes first), so a job whose
    // screens look exactly like an earlier job's still finds them as its own.
    const job = jobs.find((j) => copies.some((c) => c.job === j))!;
    const first = copies.filter((c) => c.job === job).sort(byName)[0]!;
    out.push({ name: first.name, job, bytes: first.size, copies: copies.length });
  }
  return out.sort(byName);
}

/** The ui-screenshots archive of the run a link names, as bytes, for an index and later retrieval (J-121). */
export async function downloadScreenshotArchive(o: { fetch: Fetch; runLink: string; token?: string }): Promise<{ ok: true; archive: Uint8Array; run: string } | Refused> {
  return downloadArtifact({ ...o, artifact: ARTIFACT_NAME });
}

/** Downloads one artifact of the run a link names, by name; a missing, expired or refused one is a refusal. */
async function downloadArtifact(o: { fetch: Fetch; runLink: string; token?: string; artifact: string }): Promise<{ ok: true; archive: Uint8Array; run: string } | Refused> {
  const m = RUN_LINK.exec(o.runLink);
  if (!m) return refuse(SCREENSHOT_REFUSALS.badRunLink, `${JSON.stringify(o.runLink)} is not a GitHub Actions run`);
  const [, owner, name, run] = m;
  const headers = (url: string): Record<string, string> => ({
    accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28",
    // The token goes only to GitHub's API; the download's redirect to storage is followed without it.
    ...(o.token && url.startsWith(API) ? { authorization: `Bearer ${o.token}` } : {}),
  });
  const listUrl = `${API}repos/${owner}/${name}/actions/runs/${run}/artifacts?per_page=100`;
  const list = await o.fetch(listUrl, { headers: headers(listUrl) });
  if (list.status === 401 || list.status === 403) return refuse(SCREENSHOT_REFUSALS.noAccess, `GitHub refused listing run ${run}'s artifacts (${list.status})`);
  if (!list.ok) return refuse(SCREENSHOT_REFUSALS.noArtifact, `GitHub refused listing run ${run}'s artifacts (${list.status})`);
  const artifacts = ((await list.json()) as { artifacts?: { name?: unknown; expired?: unknown; archive_download_url?: unknown }[] }).artifacts ?? [];
  const a = artifacts.find((x) => x.name === o.artifact);
  const zipUrl = typeof a?.archive_download_url === "string" ? a.archive_download_url : "";
  if (!a || !zipUrl.startsWith(`${API}repos/${owner}/${name}/actions/artifacts/`)) return refuse(SCREENSHOT_REFUSALS.noArtifact, `run ${run} has no ${o.artifact} artifact`);
  if (a.expired === true) return refuse(SCREENSHOT_REFUSALS.artifactExpired, `run ${run}'s ${o.artifact} artifact has expired`);
  const res = await o.fetch(zipUrl, { headers: headers(zipUrl) });
  if (res.status === 401 || res.status === 403) return refuse(SCREENSHOT_REFUSALS.noAccess, `GitHub refused the download of run ${run}'s ${o.artifact} (${res.status}); the token cannot read ${owner}/${name}'s artifacts`);
  if (res.status === 404 || res.status === 410) return refuse(SCREENSHOT_REFUSALS.artifactExpired, `run ${run}'s ${o.artifact} is gone (${res.status})`);
  if (!res.ok) return refuse(SCREENSHOT_REFUSALS.noArtifact, `the download of run ${run}'s ${o.artifact} failed (${res.status})`);
  return { ok: true, archive: new Uint8Array(await res.arrayBuffer()), run: run! };
}

/**
 * The screenshots of the run a job's evidence names. With jobs, only the PNGs in those jobs' folders are unpacked, and
 * an archive with PNGs but none of theirs gives an empty list.
 */
export async function readScreenshots(o: { fetch: Fetch; runLink: string; token?: string; jobs?: readonly string[] }): Promise<{ ok: true; screenshots: Screenshot[] } | Refused> {
  const d = await downloadArtifact({ ...o, artifact: ARTIFACT_NAME });
  if (!d.ok) return d;
  const run = d.run;
  let screenshots: Screenshot[] & { pngs?: number };
  const jobs = o.jobs;
  try {
    screenshots = unzipPngs(d.archive, jobs === undefined ? undefined : (n) => jobs.some((j) => inJobFolder(n, j)));
  } catch (e) {
    if (e instanceof ArchiveError) return refuse(SCREENSHOT_REFUSALS.badArchive, e.message);
    throw e;
  }
  if ((screenshots.pngs ?? screenshots.length) === 0) return refuse(SCREENSHOT_REFUSALS.noArtifact, `run ${run}'s ${ARTIFACT_NAME} artifact has no PNG`);
  return { ok: true, screenshots: [...screenshots] };
}

/**
 * J-111 (ADR-0032): the named text files of one artifact of a run, for the gate's per-file reports. The gate app has
 * no actions permission, so the workflow's own token reads them, for a public product.
 */
export async function readRunArtifact(o: { fetch: Fetch; runLink: string; token?: string; artifact: string; names: readonly string[] }):
  Promise<{ ok: true; files: Record<string, string> } | Refused> {
  const d = await downloadArtifact(o);
  if (!d.ok) return d;
  try {
    const files: Record<string, string> = {};
    for (const f of unzipFiles(d.archive, o.names)) files[f.name] = Buffer.from(f.bytes).toString("utf8");
    return { ok: true, files };
  } catch (e) {
    if (e instanceof ArchiveError) return refuse(SCREENSHOT_REFUSALS.badArchive, e.message);
    throw e;
  }
}
