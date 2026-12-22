// J-109 (kit SPEC E11, "index, then retrieval; exact before similar"): the design reviewer unpacks only the
// screenshots of the jobs it reviews. It reads the archive's central directory (its index), keeps the entries in a
// folder named for one of those jobs, and unpacks only them; MAX_ENTRIES and MAX_UNPACKED_BYTES apply to what it keeps.
// The directory itself is capped at MAX_INDEX_ENTRIES. Without jobs, it reads as before. Live, Tic Tac Toe's archive
// grew to 333 files and refused the whole v2 review (design-review run 50796112998), though each job has a few.
//   src/reviewer/screenshots.ts
//     MAX_INDEX_ENTRIES: 10000
//     readScreenshots({ fetch, runLink, token?, jobs? }): with jobs, only PNGs in a folder whose name starts with
//       "<job>-" for one of them; an archive with PNGs but none of theirs is { ok: true, screenshots: [] }; an archive
//       with no PNG at all is still no_artifact
//   src/reviewer/design-review-run.ts: each run's archive is read once (readArchive(runLink)), and every job it
//     reviews from that run gets an index of its own screenshots in it (J-121, ADR-0038: changed from naming the jobs
//     to unpack; the owner approved this locked-test change, ADR-0028)
// No network calls: fetch is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_ENTRIES, MAX_INDEX_ENTRIES, MAX_UNPACKED_BYTES, readScreenshots, SCREENSHOT_REFUSALS } from "../../src/reviewer/screenshots.ts";
import { designReviewForOutcome } from "../../src/reviewer/design-review-run.ts";
import type { ModelRequest, RunCaps } from "../../src/run/run.ts";
import { FACTORY, OUTCOME, OUTCOME_FILE, GRAPH, PRD, PRD_PATH, PRODUCT } from "../J-103/tictactoe.ts";
import { png, zip } from "./fixture.ts";

const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/50580117737/job/156071185661";
const LIST = "https://api.github.com/repos/tjgionet/tictactoe/actions/runs/50580117737/artifacts?per_page=100";
const ZIP_URL = "https://api.github.com/repos/tjgionet/tictactoe/actions/artifacts/17347452206/zip";
const A = png(2, 2, [255, 0, 0]);
const B = png(3, 3, [0, 255, 0]);

function fake(archive: Uint8Array) {
  return (async (url: string) => {
    if (url === LIST) return new Response(JSON.stringify({ total_count: 1, artifacts: [{ id: 17347452206, name: "ui-screenshots", expired: false, archive_download_url: ZIP_URL }] }), { status: 200 });
    if (url === ZIP_URL) return new Response(Buffer.from(archive), { status: 200 });
    return new Response("", { status: 404 });
  }) as any;
}
const others = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `test-results/J-5-result-${i}-phone/test-finished-1.png`, bytes: B }));
const mine = [
  { name: "test-results/J-1-board-a-phone/test-finished-1.png", bytes: A },
  { name: "test-results/J-1-board-b-desktop/test-finished-1.png", bytes: A },
  { name: "test-results/J-10-tappable-x-phone/test-finished-1.png", bytes: B },
];

test("with jobs, a big archive is read by its index and only those jobs' screenshots are unpacked", async () => {
  assert.equal(MAX_INDEX_ENTRIES, 10_000);
  const archive = zip([...others(MAX_ENTRIES + 50), ...mine, { name: "playwright-report/index.html", bytes: new TextEncoder().encode("<html>") }]);
  const r = await readScreenshots({ fetch: fake(archive), runLink: RUN, jobs: ["J-1"] });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.screenshots.map((s) => s.name).sort(), [mine[0]!.name, mine[1]!.name], "J-10's folder is not J-1's");
  const both = await readScreenshots({ fetch: fake(archive), runLink: RUN, jobs: ["J-1", "J-10"] });
  assert.ok(both.ok);
  assert.equal(both.screenshots.length, 3);
  const all = await readScreenshots({ fetch: fake(archive), runLink: RUN });
  assert.equal(!all.ok && all.reason, SCREENSHOT_REFUSALS.badArchive, "without jobs the whole archive is capped, as before");
});

test("the caps apply to the files kept, and the index has its own cap", async () => {
  const tooManyOfMine = zip(Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => ({ name: `test-results/J-1-t-${i}/test-finished-1.png`, bytes: A })));
  let r = await readScreenshots({ fetch: fake(tooManyOfMine), runLink: RUN, jobs: ["J-1"] });
  assert.equal(!r.ok && r.reason, SCREENSHOT_REFUSALS.badArchive);

  const bigOther = zip([{ name: "test-results/J-5-big/test-finished-1.png", bytes: new Uint8Array(MAX_UNPACKED_BYTES + 1) }, ...mine]);
  r = await readScreenshots({ fetch: fake(bigOther), runLink: RUN, jobs: ["J-1"] });
  assert.ok(r.ok, "another job's large file is never unpacked");
  const bigMine = zip([{ name: "test-results/J-1-big/test-finished-1.png", bytes: new Uint8Array(MAX_UNPACKED_BYTES + 1) }]);
  r = await readScreenshots({ fetch: fake(bigMine), runLink: RUN, jobs: ["J-1"] });
  assert.equal(!r.ok && r.reason, SCREENSHOT_REFUSALS.badArchive);

  const hugeIndex = zip([...others(MAX_INDEX_ENTRIES + 1), ...mine]);
  r = await readScreenshots({ fetch: fake(hugeIndex), runLink: RUN, jobs: ["J-1"] });
  assert.equal(!r.ok && r.reason, SCREENSHOT_REFUSALS.badArchive);
});

test("none of the jobs' screenshots is an empty list; no PNG at all is still a refusal", async () => {
  const r = await readScreenshots({ fetch: fake(zip(others(3))), runLink: RUN, jobs: ["J-1"] });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.screenshots, []);
  const none = await readScreenshots({ fetch: fake(zip([{ name: "a.txt", bytes: new Uint8Array([1]) }])), runLink: RUN, jobs: ["J-1"] });
  assert.equal(!none.ok && none.reason, SCREENSHOT_REFUSALS.noArtifact);
});

test("the design run reads each run once, and indexes each job it reviews from it", async () => {
  const NOW = new Date("2026-12-21T12:00:00Z");
  const CAPS: RunCaps = { calls: 5, tokens: 100_000, costUsd: 1, deadline: new Date(NOW.getTime() + 60_000) };
  const line = (o: unknown) => JSON.stringify(o) + "\n";
  const files: Record<string, string> = { "state/nodes.jsonl": "", "state/edges.jsonl": "", "state/evidence.jsonl": "" };
  for (const [job, t] of [["J-2", "tests/J-2/board.spec.ts"], ["J-3", "tests/J-3/move.spec.ts"]]) {
    files["state/nodes.jsonl"] += line({ op: "node", node: { id: t, graph: "exploration", kind: "test", title: t, status: "open" } });
    files["state/edges.jsonl"] += line({ op: "edge", edge: { src: t, dst: job, kind: "proves" } });
    for (const checkType of ["integration", "type_check"]) {
      files["state/evidence.jsonl"] += line({ op: "evidence", evidence: { testNode: t, checkType, runAt: "2026-12-21T04:00:00.000Z", passed: true, commit: "c".repeat(40), runLink: RUN } });
    }
  }
  const reads: string[] = [];
  const prompts: string[] = [];
  const r = await designReviewForOutcome({
    outcomeFile: OUTCOME_FILE, readOutcome: () => OUTCOME, factoryRepository: FACTORY,
    readFile: async (repository: string, path: string) => (repository === PRODUCT ? ({ "graph.md": GRAPH, [PRD_PATH]: PRD } as Record<string, string>)[path] : undefined),
    readRecords: async () => (f: string) => files[`state/${f}`],
    readArchive: async (runLink: string) => {
      reads.push(runLink);
      return { ok: true, archive: zip([{ name: "test-results/J-2-board-x-phone/test-finished-1.png", bytes: png(2, 2) }, { name: "test-results/J-3-move-x-phone/test-finished-1.png", bytes: png(3, 3) }]) };
    },
    model: async (q: ModelRequest) => { prompts.push(q.prompt); return { output: "", calls: [{ id: "f", name: "record_findings", input: { findings: [] } }], tokens: 10, costUsd: 0.001 }; },
    caps: CAPS, now: () => NOW,
  } as any);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(reads, [RUN], "the run is read once");
  assert.equal(prompts.length, 2);
  assert.ok(prompts[0]!.includes("test-results/J-2-board-x-phone/test-finished-1.png (job J-2"), "J-2's index");
  assert.ok(prompts[1]!.includes("test-results/J-3-move-x-phone/test-finished-1.png (job J-3"), "J-3's index (J-3 requires J-2, so J-2's is there too)");
});
