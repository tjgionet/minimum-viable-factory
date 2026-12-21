// J-111 (ADR-0032): the gate's per-file reports are read from the run's artifact with the workflow's own token (the
// gate app has no actions permission), through the same download and ZIP checks as the design reviewer's screenshots.
//   src/reviewer/screenshots.ts
//     readRunArtifact({ fetch, runLink, token?, artifact, names }) -> { ok: true, files: { name: text } } | { ok: false, reason, detail }
//     Only the named files are unpacked; a missing artifact, a refused download or a bad archive is a refusal with the
//     same reasons as readScreenshots (SCREENSHOT_REFUSALS).
// No network calls: fetch is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readRunArtifact, SCREENSHOT_REFUSALS } from "../../src/reviewer/screenshots.ts";
import { zip } from "../J-109/fixture.ts";

const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/200/job/2001";
const LIST = "https://api.github.com/repos/tjgionet/tictactoe/actions/runs/200/artifacts?per_page=100";
const ZIP_URL = "https://api.github.com/repos/tjgionet/tictactoe/actions/artifacts/77/zip";
const text = (s: string) => new TextEncoder().encode(s);
const ARCHIVE = zip([
  { name: "unit.txt", bytes: text("pass tests/J-1/scaffold.test.ts\n") },
  { name: "playwright.json", bytes: text("{\"suites\":[]}") },
  { name: "other.bin", bytes: new Uint8Array(70 * 1024 * 1024) },
]);

function fake(o: { name?: string; zipStatus?: number } = {}) {
  const calls: { url: string; auth?: string | undefined }[] = [];
  const fetch = async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, auth: init?.headers?.["authorization"] });
    if (url === LIST) return new Response(JSON.stringify({ artifacts: [{ name: o.name ?? "test-report", expired: false, archive_download_url: ZIP_URL }] }), { status: 200 });
    if (url === ZIP_URL) return o.zipStatus ? new Response("", { status: o.zipStatus }) : new Response(Buffer.from(ARCHIVE), { status: 200 });
    return new Response("", { status: 404 });
  };
  return { calls, fetch: fetch as any };
}

test("reads only the named files of the named artifact, with the token sent to GitHub's API", async () => {
  const f = fake();
  const r = await readRunArtifact({ fetch: f.fetch, runLink: RUN, token: "tok", artifact: "test-report", names: ["unit.txt", "playwright.json", "typecheck.txt"] });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.files, { "unit.txt": "pass tests/J-1/scaffold.test.ts\n", "playwright.json": "{\"suites\":[]}" }, "other.bin, 70 MiB, is never unpacked");
  assert.deepEqual(f.calls.map((c) => [c.url, c.auth]), [[LIST, "Bearer tok"], [ZIP_URL, "Bearer tok"]]);
});

test("a missing artifact or a refused download is a refusal", async () => {
  let r = await readRunArtifact({ fetch: fake({ name: "ui-screenshots" }).fetch, runLink: RUN, artifact: "test-report", names: ["unit.txt"] });
  assert.equal(!r.ok && r.reason, SCREENSHOT_REFUSALS.noArtifact);
  r = await readRunArtifact({ fetch: fake({ zipStatus: 403 }).fetch, runLink: RUN, artifact: "test-report", names: ["unit.txt"] });
  assert.equal(!r.ok && r.reason, SCREENSHOT_REFUSALS.noAccess);
  r = await readRunArtifact({ fetch: fake().fetch, runLink: "https://example.com/x", artifact: "test-report", names: ["unit.txt"] });
  assert.equal(!r.ok && r.reason, SCREENSHOT_REFUSALS.badRunLink);
});
