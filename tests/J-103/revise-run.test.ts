// J-103: the product owner's revision run for one outcome whose jobs the reviewer challenged (PRD-001; ADR-0022,
// ADR-0023, ADR-0012 rule 6, ADR-0007).
// Reads the outcome from this repository's outcomes/, finds its PRD through the product's graph.md on main, reads the
// product's records (with no credential), and asks the model only when a job of that PRD has an open criteria
// challenge and is not proven: one call, through a meter that enforces the run's caps. It returns the checked
// revision as data and writes nothing anywhere.
// No network, AWS, Bedrock or GitHub calls: the model and the readers are injected. The fixture is tjgionet/tictactoe
// as the factory left it (tests/J-103/tictactoe.ts).
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/product-owner/revise-run.ts. It exports:
//   REVISE_RUN_REFUSALS { badOutcomePath: "bad_outcome_path", notAnOutcome: "not_an_outcome", noRepository: "no_repository",
//     factoryRepository: "factory_repository", notProposed: "not_proposed", badProductGraph: "bad_product_graph",
//     noOpenChallenge: "no_open_challenge", capReached: "cap_reached" }
//   reviseForOutcome({ outcomeFile, readOutcome, factoryRepository, readFile, readRecords, model, caps, now })
//       -> { ok: true, patch, usage } | { ok: false, reason, detail, usage }
//       reason may also be one of src/product-owner/revise.ts REVISE_REFUSALS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { REVISE_RUN_REFUSALS, reviseForOutcome } from "../../src/product-owner/revise-run.ts";
import { REVISE_REFUSALS } from "../../src/product-owner/revise.ts";
import { prdJobs } from "../../src/reviewer/reviewer.ts";
import type { ModelRequest, RunCaps } from "../../src/run/run.ts";
import { CHALLENGES, FACTORY, GRAPH, OUTCOME, OUTCOME_FILE, PRD, PRD_PATH, PRODUCT, RECORDS } from "./tictactoe.ts";

const NOW = new Date("2026-12-19T18:00:00Z");
const CAPS: RunCaps = { calls: 1, tokens: 100_000, costUsd: 1, deadline: new Date(NOW.getTime() + 60_000) };
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const J2_NEW = "The child's X and the bot's O differ in both shape and colour, so a child can tell them apart at a glance";
const J2_CRITERIA = [...prdJobs(PRD).find((j) => j.id === "J-2")!.criteria, J2_NEW];
const LAST_J2 = "- Empty cells are visually distinct from marked cells\n";
const ANSWER = JSON.stringify({ jobs: [{ id: "J-2", criteria: J2_CRITERIA }] });

function world(o: { files?: Record<string, string | undefined>; records?: Record<string, string>; output?: string; outcome?: string; caps?: RunCaps } = {}) {
  const files: Record<string, string | undefined> = { "graph.md": GRAPH, [PRD_PATH]: PRD, ...o.files };
  const reads: string[] = [];
  const requests: ModelRequest[] = [];
  const recordReads: string[] = [];
  const records = o.records ?? RECORDS;
  const run = () => reviseForOutcome({
    outcomeFile: OUTCOME_FILE,
    readOutcome: (f) => { assert.equal(f, OUTCOME_FILE); return o.outcome ?? OUTCOME; },
    factoryRepository: FACTORY,
    readFile: async (repository, path) => { reads.push(`${repository}:${path}`); return repository === PRODUCT ? files[path] : undefined; },
    readRecords: async (repository) => { recordReads.push(repository); return (f) => records[`state/${f}`]; },
    model: async (r) => { requests.push(r); return { output: o.output ?? ANSWER, tokens: 1500, costUsd: 0.02 }; },
    caps: o.caps ?? CAPS,
    now: () => NOW,
  });
  return { run, reads, requests, recordReads };
}

test("revises the challenged jobs of the outcome's PRD in one metered call, and returns the checked patch", async () => {
  const w = world();
  const r = await w.run();
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.patch, {
    repository: PRODUCT, outcome: OUTCOME_FILE, prd: PRD_PATH, basePrdSha256: sha256(PRD), jobs: ["J-2"],
    content: PRD.replace(LAST_J2, `${LAST_J2}- ${J2_NEW}\n`),
  });
  assert.deepEqual(r.usage, { calls: 1, tokens: 1500, costUsd: 0.02 });
  assert.equal(w.requests.length, 1);
  assert.equal(w.requests[0]!.intentId, `revise:${OUTCOME_FILE}`);
  // Every open challenge of the PRD's jobs is in the prompt; the PRD is read from the product's main.
  const nodes = RECORDS["state/nodes.jsonl"]!.split("\n").filter(Boolean).map((l) => JSON.parse(l).node);
  for (const id of Object.values(CHALLENGES).flat()) {
    const missing = nodes.find((n) => n.id === id).payload.missing as string;
    assert.ok(w.requests[0]!.prompt.includes(missing), missing);
  }
  assert.ok(w.requests[0]!.prompt.includes("### J-6 Add single-tap new-game and rematch controls"));
  assert.deepEqual(w.reads, [`${PRODUCT}:graph.md`, `${PRODUCT}:${PRD_PATH}`]);
  assert.deepEqual(w.recordReads, [PRODUCT]);
});

test("the model's answer is checked: a proven job, an unchallenged one, or a change outside the criteria is refused", async () => {
  const cases: [unknown, string][] = [
    [{ jobs: [{ id: "J-1", criteria: ["The app starts in under a second"] }] }, REVISE_REFUSALS.provenJob],
    [{ jobs: [{ id: "J-2", criteria: J2_CRITERIA, title: "Something else" }] }, REVISE_REFUSALS.badRevision],
    [{ jobs: [{ id: "J-7", criteria: ["x"] }] }, REVISE_REFUSALS.notChallenged],
    [{ jobs: [{ id: "J-2", criteria: [] }] }, REVISE_REFUSALS.missingCriterion],
    [{ jobs: [{ id: "J-2", criteria: prdJobs(PRD).find((j) => j.id === "J-2")!.criteria }] }, REVISE_REFUSALS.unchangedCriteria],
  ];
  for (const [answer, reason] of cases) {
    const w = world({ output: JSON.stringify(answer) });
    const r = await w.run();
    assert.equal(r.ok, false, JSON.stringify(answer));
    assert.equal(!r.ok && r.reason, reason, JSON.stringify(answer));
    assert.equal(w.requests.length, 1);
    assert.deepEqual(r.usage, { calls: 1, tokens: 1500, costUsd: 0.02 });
  }
  // A job whose challenge was dismissed is no longer challenged.
  const dismissed = {
    ...RECORDS,
    "state/nodes.jsonl": RECORDS["state/nodes.jsonl"] + JSON.stringify({ op: "status", id: CHALLENGES["J-2"][0], status: "superseded" }) + "\n",
  };
  const w = world({ records: dismissed });
  const r = await w.run();
  assert.equal(!r.ok && r.reason, REVISE_REFUSALS.notChallenged);
  assert.ok(!w.requests[0]!.prompt.includes(nodeMissing(CHALLENGES["J-2"][0])), "a closed challenge is not in the prompt");
});

function nodeMissing(id: string): string {
  return RECORDS["state/nodes.jsonl"]!.split("\n").filter(Boolean).map((l) => JSON.parse(l).node).find((n) => n.id === id).payload.missing;
}

test("with no open criteria challenge on an unproven job, nothing is asked of the model", async () => {
  const closed = Object.values(CHALLENGES).flat().map((id) => JSON.stringify({ op: "status", id, status: "superseded" }) + "\n").join("");
  const none = { ...RECORDS, "state/nodes.jsonl": RECORDS["state/nodes.jsonl"] + closed };
  const w = world({ records: none });
  const r = await w.run();
  assert.equal(!r.ok && r.reason, REVISE_RUN_REFUSALS.noOpenChallenge);
  assert.deepEqual(r.usage, { calls: 0, tokens: 0, costUsd: 0 });
  assert.equal(w.requests.length, 0);

  // No records at all: nothing is challenged.
  const empty = world({ records: {} });
  const e = await empty.run();
  assert.equal(!e.ok && e.reason, REVISE_RUN_REFUSALS.noOpenChallenge);
  assert.equal(empty.requests.length, 0);
});

test("a bad outcome path, an outcome with no product, the factory itself, or a product with no PRD for it is refused before any call", async () => {
  const bad = await reviseForOutcome({
    outcomeFile: "issues/1.md", readOutcome: () => OUTCOME, factoryRepository: FACTORY, readFile: async () => GRAPH,
    readRecords: async () => () => undefined, model: async () => assert.fail("no call"), caps: CAPS, now: () => NOW,
  });
  assert.equal(!bad.ok && bad.reason, REVISE_RUN_REFUSALS.badOutcomePath);

  const cases: [ReturnType<typeof world>, string][] = [
    [world({ outcome: OUTCOME.replace("Repository: tjgionet/tictactoe\n", "") }), REVISE_RUN_REFUSALS.noRepository],
    [world({ outcome: OUTCOME.replace("tjgionet/tictactoe", FACTORY) }), REVISE_RUN_REFUSALS.factoryRepository],
    [world({ outcome: OUTCOME.replace("tjgionet/tictactoe", "TJGionet/Minimum-Viable-Factory") }), REVISE_RUN_REFUSALS.factoryRepository],
    [world({ outcome: "no title, no done-when" }), REVISE_RUN_REFUSALS.notAnOutcome],
    [world({ files: { "graph.md": undefined } }), REVISE_RUN_REFUSALS.notProposed],
    [world({ files: { "graph.md": GRAPH.replace("outcomes/tic-tac-toe.md", "outcomes/other.md") } }), REVISE_RUN_REFUSALS.notProposed],
    [world({ files: { [PRD_PATH]: undefined } }), REVISE_RUN_REFUSALS.notProposed],
    [world({ files: { "graph.md": GRAPH.replace("| J-6 |", "| X-6 |") } }), REVISE_RUN_REFUSALS.badProductGraph],
    [world({ records: { ...RECORDS, "state/edges.jsonl": RECORDS["state/edges.jsonl"] + JSON.stringify({ op: "edge", edge: { src: "J-6", dst: "J-1", kind: "requires" } }) + "\n" } }), REVISE_RUN_REFUSALS.badProductGraph],
  ];
  for (const [w, reason] of cases) {
    const r = await w.run();
    assert.equal(r.ok, false, reason);
    assert.equal(!r.ok && r.reason, reason);
    assert.equal(w.requests.length, 0, reason);
    assert.deepEqual(r.usage, { calls: 0, tokens: 0, costUsd: 0 });
  }
});

test("a run at its cap stops before the model is called", async () => {
  const w = world({ caps: { ...CAPS, calls: 0 } });
  const r = await w.run();
  assert.equal(!r.ok && r.reason, REVISE_RUN_REFUSALS.capReached);
  assert.equal(w.requests.length, 0);
  const late = world({ caps: { ...CAPS, deadline: NOW } });
  const l = await late.run();
  assert.equal(!l.ok && l.reason, REVISE_RUN_REFUSALS.capReached);
  assert.equal(late.requests.length, 0);
});
