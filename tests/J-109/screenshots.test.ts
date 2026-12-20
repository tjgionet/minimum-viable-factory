// J-109 (ADR-0026): the design reviewer reads the screenshots of the run named in a job's evidence: that run's
// `ui-screenshots` artifact in the product repository (ADR-0024 point 3), downloaded with the token it is given (the
// factory workflow's own, for a public product), and unzipped by code with no dependency.
//   src/reviewer/screenshots.ts
//     jobScreenshots(screenshots, job) -> the job's own: those in a folder whose name starts with "<job>-" (Playwright
//       names a test's folder after its file, tests/J-5/result.spec.ts -> test-results/J-5-result-...), in path order,
//       without byte-identical copies (many tests end on the same screen)
//     SCREENSHOT_REFUSALS { badRunLink: "bad_run_link", noArtifact: "no_artifact", artifactExpired: "artifact_expired",
//       noAccess: "no_access", badArchive: "bad_archive" }
//     readScreenshots({ fetch, runLink, token? }) -> { ok: true, screenshots: [{ name, bytes }] } | { ok: false, reason, detail }
//   - The run link names the product and the run (https://github.com/<owner>/<name>/actions/runs/<id>[/job/<id>]); it
//     lists that run's artifacts and downloads the one named ui-screenshots. No such artifact, an expired one, or a
//     refused download is a refusal, never an empty pass.
//   - From the archive it keeps only .png files, by their path in it (Playwright names every screenshot
//     test-finished-1.png, in a folder per test), and refuses an archive it cannot read, one with
//     more than MAX_ENTRIES entries, or one whose files unpack to more than MAX_UNPACKED_BYTES.
//   - The token is sent only to api.github.com.
// No network calls: fetch is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { jobScreenshots, MAX_ENTRIES, MAX_UNPACKED_BYTES, readScreenshots, SCREENSHOT_REFUSALS } from "../../src/reviewer/screenshots.ts";
import { png, zip } from "./fixture.ts";

const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/50580117737/job/156071185661";
const LIST = "https://api.github.com/repos/tjgionet/tictactoe/actions/runs/50580117737/artifacts?per_page=100";
const ZIP_URL = "https://api.github.com/repos/tjgionet/tictactoe/actions/artifacts/17347452206/zip";
const A = png(2, 2, [255, 0, 0]);
const B = png(3, 3, [0, 255, 0]);
const ARCHIVE = zip([
  { name: "screenshots/j6-rematch-phone.png", bytes: A },
  { name: "screenshots/j6-rematch-desktop.png", bytes: B, stored: true },
  { name: "playwright-report/index.html", bytes: new TextEncoder().encode("<html>") },
]);
const artifact = (o: Record<string, unknown> = {}) => ({ id: 17347452206, name: "ui-screenshots", expired: false, archive_download_url: ZIP_URL, ...o });

function fake(o: { artifacts?: unknown[]; zipStatus?: number; archive?: Uint8Array } = {}) {
  const calls: { url: string; auth: string | undefined }[] = [];
  const fetch = async (url: string, init?: { headers?: Record<string, string> }) => {
    const h = Object.fromEntries(Object.entries(init?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ url, auth: h["authorization"] });
    if (url === LIST) return new Response(JSON.stringify({ total_count: 1, artifacts: o.artifacts ?? [artifact()] }), { status: 200 });
    if (url === ZIP_URL) return o.zipStatus && o.zipStatus !== 200 ? new Response("", { status: o.zipStatus }) : new Response(Buffer.from(o.archive ?? ARCHIVE), { status: 200 });
    return new Response("", { status: 404 });
  };
  return { calls, fetch: fetch as any };
}

test("reads the run's ui-screenshots artifact and keeps its PNGs, by path, sending the token only to GitHub's API", async () => {
  const f = fake();
  const r = await readScreenshots({ fetch: f.fetch, runLink: RUN, token: "tok" });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.screenshots.map((s) => s.name).sort(), ["screenshots/j6-rematch-desktop.png", "screenshots/j6-rematch-phone.png"]);
  assert.deepEqual(Buffer.from(r.screenshots.find((s) => s.name === "screenshots/j6-rematch-phone.png")!.bytes), Buffer.from(A));
  assert.deepEqual(Buffer.from(r.screenshots.find((s) => s.name === "screenshots/j6-rematch-desktop.png")!.bytes), Buffer.from(B));
  assert.deepEqual(f.calls.map((c) => c.url), [LIST, ZIP_URL]);
  for (const c of f.calls) assert.equal(c.auth, "Bearer tok");
  const anon = fake();
  assert.ok((await readScreenshots({ fetch: anon.fetch, runLink: RUN })).ok);
  for (const c of anon.calls) assert.equal(c.auth, undefined, "no token, no authorization header");
});

test("a run link that is not a GitHub Actions run is refused before any request", async () => {
  for (const runLink of ["https://example.com/a/b/actions/runs/1", "https://github.com/a/b/pull/1", "https://github.com/a/b/actions/runs/x", "http://github.com/a/b/actions/runs/1"]) {
    const f = fake();
    const r = await readScreenshots({ fetch: f.fetch, runLink, token: "tok" });
    assert.equal(!r.ok && r.reason, SCREENSHOT_REFUSALS.badRunLink, runLink);
    assert.equal(f.calls.length, 0);
  }
});

test("no artifact, an expired one, a refused download, or a download from elsewhere is a refusal, never an empty pass", async () => {
  for (const [name, o, reason] of [
    ["no artifact", { artifacts: [artifact({ name: "playwright-report" })] }, SCREENSHOT_REFUSALS.noArtifact],
    ["expired", { artifacts: [artifact({ expired: true })] }, SCREENSHOT_REFUSALS.artifactExpired],
    ["401", { zipStatus: 401 }, SCREENSHOT_REFUSALS.noAccess],
    ["403", { zipStatus: 403 }, SCREENSHOT_REFUSALS.noAccess],
    ["410 gone", { zipStatus: 410 }, SCREENSHOT_REFUSALS.artifactExpired],
    ["a download URL off GitHub's API", { artifacts: [artifact({ archive_download_url: "https://evil.example/zip" })] }, SCREENSHOT_REFUSALS.noArtifact],
    ["no PNG inside", { archive: zip([{ name: "a.txt", bytes: new Uint8Array([1]) }]) }, SCREENSHOT_REFUSALS.noArtifact],
  ] as const) {
    const f = fake(o as any);
    const r = await readScreenshots({ fetch: f.fetch, runLink: RUN, token: "tok" });
    assert.equal(!r.ok && r.reason, reason, `${name}: ${JSON.stringify(r)}`);
    assert.ok(!f.calls.some((c) => c.url.startsWith("https://evil")), name);
  }
});

test("an archive it cannot read, too many entries, or too much unpacked data is refused", async () => {
  assert.equal(MAX_ENTRIES, 200);
  assert.equal(MAX_UNPACKED_BYTES, 64 * 1024 * 1024);
  const many = zip(Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => ({ name: `s/${i}.png`, bytes: A })));
  const bomb = zip([{ name: "big.png", bytes: new Uint8Array(MAX_UNPACKED_BYTES + 1) }]);
  for (const [name, archive] of [
    ["not a zip", new TextEncoder().encode("PK but not really")],
    ["truncated", ARCHIVE.slice(0, ARCHIVE.length - 30)],
    ["too many entries", many],
    ["too much unpacked", bomb],
    ["a file bigger than it says", zip([{ name: "a.png", bytes: A, statedSize: 10 }])],
    ["a file smaller than it says", zip([{ name: "a.png", bytes: A, statedSize: A.length + 10 }])],
    ["a stored file not its stated size", zip([{ name: "a.png", bytes: A, stored: true, statedSize: A.length + 10 }])],
  ] as const) {
    const r = await readScreenshots({ fetch: fake({ archive }).fetch, runLink: RUN, token: "tok" });
    assert.equal(!r.ok && r.reason, SCREENSHOT_REFUSALS.badArchive, name);
  }
});

test("a job's own screenshots are those in its tests' folders, in path order, without identical copies", () => {
  const C = png(4, 4, [0, 0, 0]);
  const shots = [
    { name: "test-results/J-5-result-J-5-win-phone/test-finished-1.png", bytes: A },
    { name: "test-results/J-5-result-J-5-draw-desktop/test-finished-1.png", bytes: B },
    { name: "test-results/J-5-result-J-5-win-desktop/test-finished-1.png", bytes: Uint8Array.from(B) },
    { name: "test-results/J-50-other-x/test-finished-1.png", bytes: C },
    { name: "test-results/J-6-newgame-J-6-x-phone/test-finished-1.png", bytes: C },
    { name: "J-5-at-the-top.png", bytes: C },
  ];
  assert.deepEqual(jobScreenshots(shots, "J-5").map((s) => s.name), [
    "test-results/J-5-result-J-5-draw-desktop/test-finished-1.png",
    "test-results/J-5-result-J-5-win-phone/test-finished-1.png",
  ]);
  assert.deepEqual(jobScreenshots(shots, "J-6").map((s) => s.name), ["test-results/J-6-newgame-J-6-x-phone/test-finished-1.png"]);
  assert.deepEqual(jobScreenshots(shots, "J-7"), []);
});
