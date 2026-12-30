// J-254 (ADR-0047, ADR-0049): what is finished does not look unfinished. Found 2026-12-30: the console still offered advice on
// tictactoe's J-27 and J-33, whose rules are proven, and Pong's job list said "open" beside ten delivered jobs.
//   src/reviewer/waiting.ts              openFindings: no advice on a job whose every current rule is proven
//   src/product-owner/product-owner.ts   writes no status in a product's job list; parseProductGraph reads a list with one or without
//   src/build-job/product-store.ts       parseProductJobs and jobFilePaths read both
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { jobFilePaths, parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { parseProductGraph, proposeJobs } from "../../src/product-owner/product-owner.ts";
import { openFindings } from "../../src/reviewer/waiting.ts";
import { recordRefusedAttempt } from "../../src/store/attempts.ts";
import type { GraphStore } from "../../src/store/graph-store.ts";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 10, minute));
const HEAD = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-play.md) | Play | outcomes/play.md |\n\n## Jobs\n\n";
const WITH = `${HEAD}| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Deal | | \`src/\` | open |\n| J-2 | Count | J-1 | \`src/\` | |\n`;
const WITHOUT = `${HEAD}| Job | Title | Requires | Anchors |\n|---|---|---|---|\n| J-1 | Deal | | \`src/\` |\n| J-2 | Count | J-1 | \`src/\` |\n`;
const PRD = "# PRD-001: Play\n\nOutcome: outcomes/play.md in acme/factory, approved by the owner.\nPersonas: a player\n\n## Done when\n- Cards are dealt\n\n## Criteria\n- PRD-001-C1 Seven cards are dealt [serves 1]\n- PRD-001-C2 No card is dealt twice [serves 1]\n- PRD-001-C3 The cards are counted [serves 1]\n";
const FILES: Record<string, string> = {
  "prd/PRD-001-play.md": PRD,
  "jobs/J-1.md": "### J-1 Deal\nRequires: none. Anchors: `src/`.\nPursues: PRD-001-C1, PRD-001-C2.\n",
  "jobs/J-2.md": "### J-2 Count\nRequires: J-1. Anchors: `src/`.\nPursues: PRD-001-C3.\n",
};
const jobsOf = (graph: string) => parseProductJobs(graph, (p) => FILES[p]);
const TEST = "tests/J-1/deal.spec.ts";
async function world() {
  const store = await productStore(jobsOf(WITH), () => undefined);
  await store.addNode({ id: TEST, graph: "exploration", kind: "test", title: TEST });
  for (const c of ["PRD-001-C1", "PRD-001-C2"]) await store.addEdge({ src: TEST, dst: c, kind: "proves" });
  return store;
}
const ran = (s: GraphStore, minute: number, second: boolean) => s.recordEvidence({
  testNode: TEST, checkType: "integration", passed: second, runAt: at(minute), commit: String(minute).padStart(40, "0"), runLink: "https://github.com/acme/game/actions/runs/1", summary: "x",
  criteria: ["PRD-001-C1", "PRD-001-C2"], tests: [{ name: "deals", criteria: ["PRD-001-C1"], passed: true }, { name: "no card twice", criteria: ["PRD-001-C2"], passed: second }],
});
const refuse = (s: GraphStore, minute: number) => recordRefusedAttempt(s, { job: "J-1", reason: "check_failed", detail: "a card is dealt twice", at: at(minute) });
const kinds = async (s: GraphStore) => (await openFindings(s, ["J-1", "J-2"], async () => true)).map((f) => `${f.job} ${f.kind}`);

test("[J-254#1] a job whose every rule is proven brings no advice; refused again once one is no longer proven, it does", async () => {
  const s = await world();
  await refuse(s, 1);
  assert.deepEqual(await kinds(s), ["J-1 advice"], "nothing of it is proven yet");
  await ran(s, 2, false);
  assert.deepEqual(await kinds(s), ["J-1 advice"], "one of its two rules is not proven");
  await ran(s, 3, true);
  assert.deepEqual(await kinds(s), [], "all of it is proven, whatever was refused before");
  await ran(s, 4, false);
  await refuse(s, 5);
  assert.deepEqual(await kinds(s), ["J-1 advice"]);
});

test("[J-254#2] a job that used its tries still waits for the owner", async () => {
  const s = await world();
  await ran(s, 1, true);
  for (let n = 2; n < 8; n++) await refuse(s, n);
  assert.deepEqual(await kinds(s), ["J-1 attempts"], "that is a question, not advice");
});

test("[J-254#3] a job list with a status, one with an empty one and one without load the same", () => {
  assert.deepEqual(jobsOf(WITHOUT), jobsOf(WITH));
  assert.deepEqual(jobFilePaths(WITHOUT, [PRD]), ["jobs/J-1.md", "jobs/J-2.md"]);
  assert.deepEqual(parseProductGraph(WITHOUT), { ok: true, jobs: ["J-1", "J-2"], prds: ["PRD-001"] });
  assert.deepEqual(parseProductGraph(WITHOUT), parseProductGraph(WITH));
  for (const bad of [WITHOUT.replace("| `src/` |\n| J-2", "| `src/` | open |\n| J-2"), WITH.replace("| open |", "|"), WITH.replace("| Status |", "| State |")]) assert.throws(() => jobsOf(bad));
});

test("[J-254#4] the plan's agent writes no status, and what it writes loads", async () => {
  const outcome = "# Count the cards\n\nWhy: the player asked.\n\nRepository: acme/game\nPersonas: a player\n\n## Done when\n- The cards are counted\n";
  const plan = async (graph: string | undefined, id: string) => {
    const r = await proposeJobs({
      intentId: "I-1", outcome: { file: "outcomes/count.md", text: outcome }, factoryRepository: "acme/factory", granted: ["acme/game"], readGraph: async () => graph, marker: "f".repeat(32),
      call: (async () => ({ output: JSON.stringify({ repository: "acme/game", prd: { id: "PRD-002", title: "Count" }, jobs: [{ id, title: "Count again", criteria: ["Every card is counted."], requires: [], anchors: ["src/"] }] }), tokens: 1, costUsd: 0 })) as any,
    });
    assert.ok(r.ok, JSON.stringify(r));
    const written = r.patch.files.find((f) => f.path === "graph.md")!.content;
    assert.ok((parseProductGraph(written) as { jobs: string[] }).jobs.includes(id));
    return written;
  };
  const fresh = await plan(undefined, "J-1");
  assert.ok(fresh.includes("| Job | Title | Requires | Anchors |\n|---|---|---|---|\n| J-1 | Count again | | `src/` |\n"), fresh);
  assert.doesNotMatch(fresh, /status|open/i);
  assert.ok((await plan(WITHOUT, "J-3")).includes("| J-2 | Count | J-1 | `src/` |\n| J-3 | Count again | | `src/` |\n"));
  const old = await plan(WITH, "J-3");
  assert.ok(old.includes("| J-1 | Deal | | `src/` | open |\n"), "what is there stays as it is");
  assert.ok(old.includes("| J-3 | Count again | | `src/` | |\n"), "a list that has the column keeps it, with nothing in it");
});
