// J-142 (ADR-0045 point 7): the proof check's verdict, from the whole tree. Green only when every outcome line is met
// or replaced, every inherited mandate is met, pending or guidance, every live criterion is proven, and no mandate is
// empty; its summary lists what is not. A job's tests pull request may merge while only its own criteria are red.
//   src/proof/check.ts
//     proofVerdict(store, requiredChecks, now, o?: { allowRed?: ReadonlySet<string> }) -> { green, summary: string[] }:
//       allowRed holds the criteria of a job whose tests pull request this is; they do not make it red.
//   src/proof/check-cli.ts prints the verdict for a product (PRODUCT=owner/name) and exits 1 when it is not green.
// Posting it as a required check on a product's commits waits for the owner's choice of how (the gate app reads checks;
// writing them needs a permission only the owner can grant). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { proofVerdict } from "../../src/proof/check.ts";
import { outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";

const PRD = (lines: string) => `# PRD-009: v9\n\n## Done when\n${lines}\n\n## Criteria\n- PRD-009-C1 Board fits [subject: board; serves 1]\n- PRD-009-C2 No words [subject: words; serves 2]\n\n## Jobs\n\n### J-50 Fit\nRequires: none. Anchors: \`src/\`.\nPursues: PRD-009-C1.\n\n### J-51 Words\nRequires: none. Anchors: \`src/\`.\nPursues: PRD-009-C2.\n`;
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-50 | Fit |  | `src/` | open |\n| J-51 | Words |  | `src/` | open |\n";
const NOW = new Date(Date.UTC(2026, 11, 24, 12));

async function store(lines: string, results: Record<string, boolean>) {
  const read = (p: string) => (p === "prd/PRD-009-v9.md" ? PRD(lines) : undefined);
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read) });
  for (const [c, passed] of Object.entries(results)) {
    const job = c === "PRD-009-C1" ? "J-50" : "J-51";
    const t = `tests/${job}/a.spec.ts`;
    await s.addNode({ id: t, graph: "exploration", kind: "test", title: t, payload: { job } });
    await s.addEdge({ src: t, dst: job, kind: "proves" });
    await s.addEdge({ src: t, dst: c, kind: "proves" });
    await s.recordEvidence({ testNode: t, checkType: "integration", passed, runAt: new Date(0), commit: "a".repeat(40), runLink: "l", criteria: [c] });
    await s.recordEvidence({ testNode: t, checkType: "type_check", passed: true, runAt: new Date(0), commit: "a".repeat(40), runLink: "l" });
  }
  return s;
}

test("green only when the whole tree is", async () => {
  const ok = await proofVerdict(await store("- It fits\n- Nothing to read", { "PRD-009-C1": true, "PRD-009-C2": true }), PRODUCT_CHECKS, NOW);
  assert.deepEqual(ok, { green: true, summary: [] });
  const red = await proofVerdict(await store("- It fits\n- Nothing to read", { "PRD-009-C1": true, "PRD-009-C2": false }), PRODUCT_CHECKS, NOW);
  assert.equal(red.green, false);
  assert.ok(red.summary.some((x) => /PRD-009-C2/.test(x)));
  assert.ok(red.summary.some((x) => /PRD-009#2/.test(x)));
  const untested = await proofVerdict(await store("- It fits\n- Nothing to read", { "PRD-009-C1": true }), PRODUCT_CHECKS, NOW);
  assert.ok(untested.summary.some((x) => /PRD-009-C2/.test(x) && /no test/.test(x)));
  const unserved = await proofVerdict(await store("- It fits\n- Nothing to read\n- Everything else", { "PRD-009-C1": true, "PRD-009-C2": true }), PRODUCT_CHECKS, NOW);
  assert.ok(unserved.summary.some((x) => /PRD-009#3/.test(x) && /unserved/.test(x)));
});

test("a job's tests pull request may merge while only its own criteria are red", async () => {
  const s = await store("- It fits\n- Nothing to read", { "PRD-009-C1": true, "PRD-009-C2": false });
  assert.equal((await proofVerdict(s, PRODUCT_CHECKS, NOW, { allowRed: new Set(["PRD-009-C2"]) })).green, true);
  assert.equal((await proofVerdict(s, PRODUCT_CHECKS, NOW, { allowRed: new Set(["PRD-009-C1"]) })).green, false);
});
