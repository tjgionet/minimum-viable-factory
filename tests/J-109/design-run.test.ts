// J-109 (ADR-0026): the design reviewer's run for one outcome, and what it hands the gate.
//   src/reviewer/design-review-run.ts
//     DESIGN_RUN_REFUSALS { badOutcomePath, noRepository, factoryRepository, notProposed, badProductGraph,
//       nothingToReview: "nothing_to_review", screenshotsRefused: "screenshots_refused", capReached }
//     designReviewForOutcome({ outcomeFile, readOutcome, factoryRepository, readFile, readRecords, readArchive,
//       model, caps, now }) -> { ok: true, patch, skipped: [{ job, reason }], usage } | { ok: false, reason, detail, skipped, usage }
//   - It reviews the proven jobs no design review has read with their latest run (src/store/design-findings.ts
//     designReviewTargets), each by retrieval from an index of its screenshots in that run (J-121, ADR-0038:
//     changed from pushing the job's screenshots; the owner approved this locked-test change, ADR-0028).
//   - It reads every target's run archive before any model call: a refused read (no access, expired, no artifact)
//     ends the run with screenshots_refused and no model call. A job with no screenshots of its own is skipped
//     (no_screenshots), never passed; with nothing left it refuses with nothing_to_review, with no model call.
//   - Metered calls, a few per job (turns); the run's caps apply.
//   src/reviewer/design-patch.ts
//     DesignReviewPatch { repository, outcome, reviews: [{ job, runLink, findings: [{ what, why }] }] }
//     encodeDesignPatch(patch) -> one base64 line; decodeDesignPatch(text) -> the patch, or throws on anything else
// No network calls: the readers and the model are injected. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DESIGN_RUN_REFUSALS, designReviewForOutcome } from "../../src/reviewer/design-review-run.ts";
import { decodeDesignPatch, encodeDesignPatch } from "../../src/reviewer/design-patch.ts";
import { SCREENSHOT_REFUSALS } from "../../src/reviewer/screenshots.ts";
import type { ModelRequest, RunCaps } from "../../src/run/run.ts";
import { FACTORY, GRAPH, OUTCOME, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT } from "../J-103/tictactoe.ts";
import { png, zip } from "./fixture.ts";

const NOW = new Date("2026-12-20T21:00:00Z");
const CAPS: RunCaps = { calls: 5, tokens: 100_000, costUsd: 1, deadline: new Date(NOW.getTime() + 60_000) };
const RUN = "https://github.com/tjgionet/tictactoe/actions/runs/50580117737/job/156071185661";
const line = (o: unknown) => JSON.stringify(o) + "\n";
const proven = (jobs: string[]) => {
  const files = { "state/nodes.jsonl": "", "state/edges.jsonl": "", "state/evidence.jsonl": "" };
  for (const j of jobs) {
    const t = `tests/${j}/a.spec.ts`;
    files["state/nodes.jsonl"] += line({ op: "node", node: { id: t, graph: "exploration", kind: "test", title: t, status: "open" } });
    files["state/edges.jsonl"] += line({ op: "edge", edge: { src: t, dst: j, kind: "proves" } });
    for (const checkType of ["integration", "type_check"]) {
      files["state/evidence.jsonl"] += line({ op: "evidence", evidence: { testNode: t, checkType, runAt: "2026-12-20T04:22:45.000Z", passed: true, commit: "c".repeat(40), runLink: RUN } });
    }
  }
  return files;
};
const SHOTS = [
  { name: "test-results/J-2-board-J-2-grid-phone/test-finished-1.png", bytes: png(2, 2, [1, 2, 3]) },
  { name: "test-results/J-5-result-J-5-win-phone/test-finished-1.png", bytes: png(2, 2, [4, 5, 6]) },
];
const FINDING = { what: "The O is pale grey", why: "A five-year-old may not see it" };

function world(o: { records?: Record<string, string>; screenshots?: (runLink: string) => Promise<any>; findings?: unknown; caps?: RunCaps } = {}) {
  const requests: ModelRequest[] = [];
  const shotReads: string[] = [];
  const records: Record<string, string> = o.records ?? proven(["J-1", "J-2", "J-3", "J-4", "J-5"]);
  const run = () => designReviewForOutcome({
    outcomeFile: OUTCOME_FILE, readOutcome: () => OUTCOME, factoryRepository: FACTORY,
    readFile: async (repository, path) => (repository === PRODUCT ? { "graph.md": GRAPH, [PRD_PATH]: PRD }[path] : undefined),
    readRecords: async () => (f) => records[`state/${f}`],
    readArchive: async (runLink) => {
      shotReads.push(runLink);
      const read = o.screenshots ? await o.screenshots(runLink) : { ok: true, screenshots: SHOTS };
      return read.ok ? { ok: true, archive: zip(read.screenshots) } : read;
    },
    // Views the job's own screenshot from the index, then records.
    model: async (r) => {
      requests.push(structuredClone(r));
      const job = r.intentId.split(":").pop();
      const own = SHOTS.find((x) => r.prompt.includes(`${x.name} (job ${job}`))!.name;
      const calls = (r.turns ?? []).length === 0
        ? [{ id: "v", name: "view_screenshots", input: { names: [own] } }]
        : [{ id: "f", name: "record_findings", input: { findings: o.findings ?? [{ ...FINDING, screenshots: [own] }] } }];
      return { output: "", calls, tokens: 1000, costUsd: 0.02 };
    },
    caps: o.caps ?? CAPS, now: () => NOW,
  });
  return { run, requests, shotReads };
}

test("reviews each proven job with its own screenshots, one call each, and skips one with none", async () => {
  const w = world();
  const r = await w.run();
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.patch, {
    repository: PRODUCT, outcome: OUTCOME_FILE,
    reviews: [
      { job: "J-2", runLink: RUN, findings: [FINDING], viewed: [SHOTS[0]!.name], used: [SHOTS[0]!.name] },
      { job: "J-5", runLink: RUN, findings: [FINDING], viewed: [SHOTS[1]!.name], used: [SHOTS[1]!.name] },
    ],
  });
  assert.deepEqual(r.skipped, [{ job: "J-1", reason: "no_screenshots" }, { job: "J-3", reason: "no_screenshots" }, { job: "J-4", reason: "no_screenshots" }]);
  assert.equal(w.requests.length, 4, "two turns per job");
  assert.deepEqual(w.requests.filter((q) => (q.turns ?? []).length > 0).map((q) => q.turns![0]!.results[0]!.images?.length), [1, 1], "each job views its own screenshot");
  const of = (job: string) => w.requests.find((q) => q.intentId.endsWith(`:${job}`))!;
  assert.ok(of("J-2").prompt.includes("Nine cells are displayed in a 3×3 grid"), "J-2's criteria");
  assert.ok(of("J-5").prompt.includes("simple language appropriate for a 5-year-old"), "J-5's criteria");
  assert.deepEqual(w.shotReads, [RUN], "the run's screenshots are read once");
  assert.deepEqual(r.usage, { calls: 4, tokens: 4000, costUsd: 0.08 });
});

test("a refused screenshot read ends the run before any model call", async () => {
  for (const reason of [SCREENSHOT_REFUSALS.noAccess, SCREENSHOT_REFUSALS.artifactExpired, SCREENSHOT_REFUSALS.noArtifact]) {
    const w = world({ screenshots: async () => ({ ok: false, reason, detail: "d" }) });
    const r = await w.run();
    assert.equal(!r.ok && r.reason, DESIGN_RUN_REFUSALS.screenshotsRefused, reason);
    assert.ok(!r.ok && r.detail.includes(reason));
    assert.equal(w.requests.length, 0);
  }
});

test("nothing proven, or no job with screenshots, is nothing to review, with no model call", async () => {
  for (const [name, o] of [
    ["nothing proven", { records: {} }],
    ["no screenshots of its own", { screenshots: async () => ({ ok: true, screenshots: [{ name: "test-results/J-9-x/a.png", bytes: png(1, 1) }] }) }],
  ] as const) {
    const w = world(o as any);
    const r = await w.run();
    assert.equal(!r.ok && r.reason, DESIGN_RUN_REFUSALS.nothingToReview, name);
    assert.equal(w.requests.length, 0, name);
  }
});

test("the run's caps apply: at its call cap it stops with cap_reached", async () => {
  const w = world({ caps: { ...CAPS, calls: 1 } });
  const r = await w.run();
  assert.equal(!r.ok && r.reason, DESIGN_RUN_REFUSALS.capReached);
  assert.equal(w.requests.length, 1);
});

test("a bad model answer refuses the run", async () => {
  const r = await world({ findings: [{ what: "Looks great!" }] }).run();
  assert.equal(!r.ok && r.reason, "bad_output");
});

test("the outcome and the product are checked as the other agents check them", async () => {
  const bad = (o: Partial<Parameters<typeof designReviewForOutcome>[0]>) =>
    designReviewForOutcome({
      outcomeFile: OUTCOME_FILE, readOutcome: () => OUTCOME, factoryRepository: FACTORY,
      readFile: async (repository, path) => (repository === PRODUCT ? { "graph.md": GRAPH, [PRD_PATH]: PRD }[path] : undefined),
      readRecords: async () => () => undefined, readArchive: async () => ({ ok: true, archive: zip([]) }),
      model: async () => { throw new Error("no model call"); }, caps: CAPS, now: () => NOW, ...o,
    });
  assert.equal(await bad({ outcomeFile: "../x.md" }).then((r) => !r.ok && r.reason), DESIGN_RUN_REFUSALS.badOutcomePath);
  assert.equal(await bad({ readOutcome: () => OUTCOME.replace("Repository: tjgionet/tictactoe\n", "") }).then((r) => !r.ok && r.reason), DESIGN_RUN_REFUSALS.noRepository);
  assert.equal(await bad({ factoryRepository: PRODUCT }).then((r) => !r.ok && r.reason), DESIGN_RUN_REFUSALS.factoryRepository);
  assert.equal(await bad({ readFile: async () => undefined }).then((r) => !r.ok && r.reason), DESIGN_RUN_REFUSALS.notProposed);
});

test("the patch the gate receives is one base64 line, decoded strictly", () => {
  const p = { repository: PRODUCT, outcome: OUTCOME_FILE, reviews: [{ job: "J-2", runLink: RUN, findings: [{ what: "w", why: "y" }] }] };
  const text = encodeDesignPatch(p);
  assert.match(text, /^[A-Za-z0-9+/]+={0,2}$/);
  assert.deepEqual(decodeDesignPatch(text), p);
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v), "utf8").toString("base64");
  for (const [name, v] of [
    ["extra key", { ...p, jobs: [] }],
    ["review extra key", { ...p, reviews: [{ ...p.reviews[0], challenges: [] }] }],
    ["finding extra key", { ...p, reviews: [{ ...p.reviews[0], findings: [{ what: "w", why: "y", job: "J-1" }] }] }],
    ["bad job", { ...p, reviews: [{ ...p.reviews[0], job: "J-2; rm" }] }],
    ["no reviews", { ...p, reviews: [] }],
    ["bad repository", { ...p, repository: "a/b/c" }],
    ["bad outcome", { ...p, outcome: "../x.md" }],
  ] as const) {
    assert.throws(() => decodeDesignPatch(enc(v)), Error, name);
  }
  assert.throws(() => decodeDesignPatch("not base64!"));
});
