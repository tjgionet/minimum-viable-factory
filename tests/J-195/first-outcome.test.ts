// J-195 (ADR-0045 points 2, 4 and 7): a new project's first outcome can be planned and built. Found with Pong's:
//   - its product owner tagged each criterion "[bumper input: …; serves 2]", not "[subject: …; serves 2]". Code read no tag, took
//     the proposal for one of a product that names no lines yet, and merged it: every line of the outcome was unserved;
//   - the gate then refused its first job's code (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52065212014),
//     because the jobs not built yet had no tests: with more than one job, none could ever merge.
//   src/product-owner/product-owner.ts  proposeJobs, with planning: a product with no PRD yet must name the lines too; one more
//                                       answer after a refusal for a tag, with PRODUCT_OWNER_TAG_RETRY_RULES
//   src/product-owner/revise.ts         checkRevision: where a PRD names the lines, a revised criterion names one it has
//   src/proof/check.ts                  notYetBuilt(store, requiredChecks): criteria no test names, whose jobs are all undelivered
//   src/proof/product-verdict.ts        a job's code is judged without them, and main's own verdict is not
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProductJobs, outcomeLines, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { PRODUCT_OWNER_TAG_RETRY_RULES, proposeJobs } from "../../src/product-owner/product-owner.ts";
import { checkRevision } from "../../src/product-owner/revise.ts";
import { notYetBuilt, proofVerdict } from "../../src/proof/check.ts";

const GAME = "acme/game", NOW = new Date("2026-12-27T12:00:00Z");
const OUTCOME = `# Game\n\nPersonas: a child\nRepository: ${GAME}\n\nA game.\n\n## Done when\n- The bumper moves\n- The ball moves\n`;
const proposal = (tag: (n: number) => string) => JSON.stringify({ repository: GAME, prd: { id: "PRD-001", title: "Game" }, jobs: [
  { id: "J-1", title: "Bumper", criteria: [`The bumper moves ${tag(1)}`], requires: [], anchors: ["src/"] },
  { id: "J-2", title: "Ball", criteria: [`The ball moves ${tag(2)}`], requires: ["J-1"], anchors: ["src/"] },
] });
const good = proposal((n) => `[subject: thing ${n}; serves ${n}]`), bad = proposal((n) => `[thing ${n}: moves; serves ${n}]`);

async function propose(answers: string[]) {
  const prompts: string[] = [];
  const call: any = async (r: any) => {
    prompts.push(r.prompt);
    const tool = r.tools.find((t: any) => t.name !== "read_files");
    return { output: "", calls: [{ id: `a${prompts.length}`, name: tool.name, input: { text: answers[Math.min(prompts.length, answers.length) - 1]! } }], tokens: 1, costUsd: 0.001 };
  };
  const result = await proposeJobs({ intentId: "I", outcome: { file: "outcomes/game.md", text: OUTCOME }, factoryRepository: "acme/factory", granted: [GAME], readGraph: async () => undefined, call, marker: "M".repeat(32), planning: { index: [], read: async () => undefined, reads: [], refused: [] } } as any);
  return { result, prompts };
}

test("a new project's criteria must name the lines they serve; a tag in another form gets one more answer", async () => {
  const mended = await propose([bad, good]);
  assert.ok(mended.result.ok, JSON.stringify(mended.result));
  assert.equal(mended.prompts.length, 2);
  assert.ok(mended.prompts[1]!.includes(PRODUCT_OWNER_TAG_RETRY_RULES.split("\n")[0]!));
  assert.match(mended.prompts[1]!, /J-1#1 names no outcome line/);
  assert.match(PRODUCT_OWNER_TAG_RETRY_RULES, /\[subject: <a few lowercase words>; serves N\]/);
  const twice = await propose([bad]);
  assert.deepEqual([twice.result.ok, twice.prompts.length], [false, 2]);
  assert.equal((await propose([good])).prompts.length, 1);
});

const PRD = "# PRD-001: Game\n\n## Done when\n- The bumper moves\n- The ball moves\n\n## Jobs\n\n### J-1 Bumper\nRequires: none. Anchors: `src/`.\n\n- The bumper moves [subject: bumper; serves 1]\n\n### J-2 Ball\nRequires: J-1. Anchors: `src/`.\n\n- The ball moves [subject: ball; serves 2]\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-game.md) | Game | outcomes/game.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Bumper |  | `src/` | open |\n| J-2 | Ball | J-1 | `src/` | open |\n";

test("a revision keeps the lines each criterion serves", () => {
  const ctx = { challenged: ["J-2"], proven: [] };
  const to = (line: string) => checkRevision(PRD, PRD.replace("- The ball moves [subject: ball; serves 2]", line), ctx);
  assert.equal(to("- The ball falls [subject: ball; serves 2]").ok, true);
  for (const line of ["- The ball falls", "- The ball falls [ball: falls; serves 2]", "- The ball falls [subject: ball]", "- The ball falls [subject: ball; serves 3]"]) {
    const r = to(line);
    assert.deepEqual([r.ok, (r as any).reason], [false, "bad_criterion"], line);
  }
  const untagged = PRD.replaceAll(/ \[subject[^\]]*\]/g, "");
  assert.equal(checkRevision(untagged, untagged.replace("- The ball moves\n\n", "- The ball moves\n\n").replace(/- The ball moves\n$/, "- The ball falls\n"), ctx).ok, true, "a PRD that names no lines is as before");
});

async function tree(o: { tested?: Record<string, boolean>; delivered?: string[] } = {}) {
  const read = (p: string) => (p === "prd/PRD-001-game.md" ? PRD : undefined);
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read) });
  for (const [job, passed] of Object.entries(o.tested ?? {})) {
    const t = `tests/${job}/a.spec.ts`, at = { runAt: new Date(0), commit: "a".repeat(40), runLink: "l" };
    await s.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job } });
    for (const dst of [job, `${job}#1`]) await s.addEdge({ src: t, dst, kind: "proves" });
    await s.recordEvidence({ testNode: t, checkType: "integration", passed, criteria: [`${job}#1`], ...at });
    await s.recordEvidence({ testNode: t, checkType: "type_check", passed: true, ...at });
  }
  for (const job of o.delivered ?? []) await s.addNode({ id: `d-${job}`, graph: "exploration", kind: "delivery", payload: { job, final: true, mergedAt: NOW.toISOString() } });
  return s;
}

test("a criterion waits to be built while no test names it and no job that pursues it is delivered", async () => {
  assert.deepEqual([...await notYetBuilt(await tree(), PRODUCT_CHECKS)].sort(), ["J-1#1", "J-2#1"]);
  assert.deepEqual([...await notYetBuilt(await tree({ tested: { "J-1": true } }), PRODUCT_CHECKS)], ["J-2#1"]);
  assert.deepEqual([...await notYetBuilt(await tree({ tested: { "J-1": true, "J-2": false } }), PRODUCT_CHECKS)], [], "a red test is not waiting");
  assert.deepEqual([...await notYetBuilt(await tree({ tested: { "J-1": true }, delivered: ["J-2"] }), PRODUCT_CHECKS)], [], "delivered with no test is a gap");
});

test("the first job's code can merge while the second waits, and not into a tree with another job's red test", async () => {
  const verdict = async (s: any) => proofVerdict(s, PRODUCT_CHECKS, NOW, { allowRed: new Set(["J-1#1", ...await notYetBuilt(s, PRODUCT_CHECKS)]) });
  assert.deepEqual(await verdict(await tree()), { green: true, summary: [] });
  assert.equal((await verdict(await tree({ tested: { "J-2": false } }))).green, false);
  assert.equal((await proofVerdict(await tree(), PRODUCT_CHECKS, NOW)).green, false, "main itself is not green until all is built");
  const source = readFileSync(new URL("../../src/proof/product-verdict.ts", import.meta.url), "utf8");
  assert.match(source, /o\.allowRedForJob \? new Set\(\[\.\.\.pursuedCriteria\(jobs, o\.allowRedForJob\), \.\.\.await notYetBuilt\(store, PRODUCT_CHECKS\)\]\)/);
});
