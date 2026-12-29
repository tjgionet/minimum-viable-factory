// J-234 (ADR-0022, ADR-0023): a changed outcome reaches the plan made from it. Found with Pong v3, whose owner added a line to
// an outcome that was already planned.
//   src/planning/prd.ts               withDoneWhen(prd, lines): the PRD with its copy of the list brought up to the outcome
//   src/product-owner/revise.ts       checkRevision(…, { doneWhen }), reviseJobs
//   src/gate/revision-writer.ts       checks the copy against the approved outcome on this factory's main
//   src/coordinator/next-step.ts      approved(outcome): its text and when it last changed
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { nextStep } from "../../src/coordinator/next-step.ts";
import { doneWhenOf, withDoneWhen } from "../../src/planning/prd.ts";
import { checkRevision, reviseJobs } from "../../src/product-owner/revise.ts";

const NOW = new Date("2026-12-29T12:00:00Z"), PATH = "prd/PRD-001-play.md", LINES = ["It plays, on every phone", "It rings"];
const PRD = "# PRD-001: Play\n\nOutcome: outcomes/play.md\n\n## Done when\n- It plays\n\n## Jobs\n\n### J-1 Bounce\nRequires: none. Anchors: `src/`.\n\n- The ball bounces [subject: bounce; serves 1]\n";
const OUTCOME = `# Play\n\nPersonas: a child\nRepository: acme/game\n\nA game.\n\n## Done when\n${LINES.map((l) => `- ${l}`).join("\n")}\n`;
const GRAPH = `# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](${PATH}) | Play | outcomes/play.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Bounce | | \`src/\` | open |\n`;
const RINGS = "The bell rings [subject: bell; serves 2]";
const revised = (prd: string) => prd.replace(/^(- The ball bounces .*)$/m, `$1\n- ${RINGS}`);
const check = (after: string, doneWhen?: string[]) => checkRevision(PRD, after, { challenged: ["J-1"], proven: [], ...(doneWhen ? { doneWhen } : {}) }) as any;

test("the plan's copy becomes the outcome's list, and nothing else of the plan changes", () => {
  const now = withDoneWhen(PRD, LINES);
  assert.deepEqual(doneWhenOf(now), LINES);
  assert.equal(now.replace(LINES.map((l) => `- ${l}`).join("\n"), "- It plays"), PRD);
  assert.equal(withDoneWhen(PRD, ["It plays"]), PRD);
  assert.equal(withDoneWhen(PRD, []), PRD);
});

test("a revision may bring the copy up to the approved outcome, and to nothing else", () => {
  const now = revised(withDoneWhen(PRD, LINES));
  assert.deepEqual(check(now, LINES).revised, ["J-1"]);
  assert.equal(check(now).reason, "outside_criteria", "not without the approved outcome");
  assert.equal(check(revised(withDoneWhen(PRD, ["It pays"])), LINES).reason, "outside_criteria");
  assert.equal(check(revised(PRD), LINES).reason, "bad_criterion", "a criterion serves a line the copy has");
  assert.match(readFileSync(new URL("../../src/gate/revision-apply-cli.ts", import.meta.url), "utf8"), /revisionWriter\(\{ \.\.\.app, outcome:/);
});

test("the reviser plans against the outcome as it is now", async () => {
  const prompts: string[] = [];
  const call: any = async (r: any) => { prompts.push(r.prompt); return { output: JSON.stringify({ jobs: [{ id: "J-1", criteria: ["The ball bounces [subject: bounce; serves 1]", RINGS] }] }), tokens: 1, costUsd: 0.001 }; };
  const r = await reviseJobs({ intentId: "I", outcome: { file: "outcomes/play.md", text: OUTCOME }, repository: "acme/game", prd: { path: PATH, text: PRD }, challenges: [{ id: "c", job: "J-1", missing: "m", why: "w" }], proven: [], call, marker: "M".repeat(32) });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(doneWhenOf(r.patch.content), LINES);
  assert.equal(prompts.length, 1);
});

test("an outcome that changed after its last review is reviewed again, once", async () => {
  const next = async (o: { text?: string; at: string }) => {
    const store = await productStore(parseProductJobs(GRAPH, (p) => (p === PATH ? PRD : undefined)));
    await store.addNode({ id: "r1", graph: "exploration", kind: "review", title: "review of J-1", status: "open", payload: { jobs: ["J-1"], at: "2026-12-29T02:00:00.000Z" } } as any);
    return nextStep({ product: "acme/game", outcomes: ["outcomes/play.md"], graph: GRAPH, prd: (p) => (p === PATH ? PRD : undefined), store, tested: async () => false, decided: [], now: NOW, approved: () => ({ text: o.text ?? OUTCOME, at: o.at }) });
  };
  assert.deepEqual(await next({ at: "2026-12-29T03:00:00.000Z" }), { step: "review", outcome: "outcomes/play.md" });
  assert.deepEqual(await next({ at: "2026-12-29T01:00:00.000Z" }), { step: "build" }, "reviewed since");
  assert.deepEqual(await next({ at: "2026-12-29T03:00:00.000Z", text: OUTCOME.replace(LINES.map((l) => `- ${l}`).join("\n"), "- It plays") }), { step: "build" }, "other words of it say nothing new to the plan");
});
