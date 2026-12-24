// J-137 (ADR-0045 point 5, ADR-0047 points 1 and 5; kit 0.15.0): enterprise mandates are made of criteria and concepts,
// their criteria are checked on each product's main, and a product's criteria inherit the mandates in their scope.
// Why: ER-001 to ER-003 were enforced only inside tests; no workflow ran them, so no product was held to them.
//   enterprise/ER-n/requirement.json gains "criteria": [{ id, text, check }] and "concepts": [{ id, text }].
//   src/enterprise/mandates.ts
//     readEnterpriseMandates(dir) -> { id, title, scope, status, criteria, concepts }[], refusing a criterion whose
//       ID is not "<ER-n>-C<m>", a concept not "<ER-n>-K<m>", or a check not in MANDATE_CHECKS.
//     MANDATE_CHECKS: "no-secrets" (no file holds a secret-shaped string), "infrastructure-templates" (every template
//       under infra/ passes ER-003's rules; none is a pass).
//     runMandateChecks(mandates, files) -> { criterion, mandate, passed, detail }[] for each in-force criterion.
//   src/build-job/product-jobs.ts productStore(…, { mandates }): each in-force mandate a node (graph "enterprise", kind
//     "requirement"), its criteria (payload.source) with "serves" edges to it, its concepts with "part_of"; an "inherits"
//     edge from each criterion serving an outcome line to each in-force mandate with criteria whose scope is
//     "every-job"; "proves" edges from any check type's latest record that names criteria.
//   src/proof/tree.ts
//     mandateStatus(store, now) -> Map<mandate, "met" | "unmet" | "unserved" | "guidance" | "pending">: guidance when
//       made only of concepts; pending while none of its criteria has evidence yet; met when every criterion's checks
//       ("static") pass at their latest run.
//     provenCriterionIds: a criterion that inherits an unmet or unserved mandate is not proven; pending and guidance
//       hold nothing back.
//   src/gate/job-evidence.ts recordMain runs the mandates' checks over main's files and records "static" evidence on
//     a test node per criterion ("enterprise/<criterion>"); src/gate/main-evidence-cli.ts passes the factory's mandates.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MANDATE_CHECKS, readEnterpriseMandates, runMandateChecks } from "../../src/enterprise/mandates.ts";
import { outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";
import { mandateStatus, provenCriterionIds } from "../../src/proof/tree.ts";

const ENTERPRISE = new URL("../../enterprise/", import.meta.url).pathname;
const j = (...parts: string[]) => parts.join("");

test("the factory's enterprise mandates are made of criteria and concepts", () => {
  const m = readEnterpriseMandates(ENTERPRISE);
  const byId = new Map(m.map((x) => [x.id, x]));
  assert.deepEqual(byId.get("ER-001")!.criteria.map((c) => [c.id, c.check]), [["ER-001-C1", "no-secrets"]]);
  assert.equal(byId.get("ER-002")!.criteria.length, 0, "no product-side check yet: a concept, guidance");
  assert.ok(byId.get("ER-002")!.concepts.length > 0);
  assert.deepEqual(byId.get("ER-003")!.criteria.map((c) => [c.id, c.check]), [["ER-003-C1", "infrastructure-templates"]]);
  for (const x of m) for (const c of x.criteria) assert.ok(c.check in MANDATE_CHECKS, c.check);
});

test("the checks run over a product's files", () => {
  const clean = [{ path: "src/main.ts", text: "export const x = 1;\n" }];
  const leaked = [...clean, { path: "src/config.ts", text: `const key = "${j("AKIA", "IOSFODNN7", "EXAMPLE")}";\n` }];
  assert.equal(MANDATE_CHECKS["no-secrets"]!(clean).passed, true);
  const r = MANDATE_CHECKS["no-secrets"]!(leaked);
  assert.equal(r.passed, false);
  assert.match(r.detail, /src\/config\.ts/);
  assert.doesNotMatch(r.detail, /IOSFODNN7/, "a finding never shows the secret");
  assert.equal(MANDATE_CHECKS["infrastructure-templates"]!(clean).passed, true, "no infra/: nothing to break");
  const results = runMandateChecks(readEnterpriseMandates(ENTERPRISE), leaked);
  assert.deepEqual(results.map((x) => [x.criterion, x.passed]), [["ER-001-C1", false], ["ER-003-C1", true]]);
});

const PRD = `# PRD-009: v9

## Done when
- The board fits

## Criteria
- PRD-009-C1 Board fits [subject: board fits on screen; serves 1]

## Jobs

### J-50 Fit
Requires: none. Anchors: \`src/\`.
Pursues: PRD-009-C1.
`;
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-50 | Fit |  | `src/` | open |\n";
const read = (p: string) => (p === "prd/PRD-009-v9.md" ? PRD : undefined);
const NOW = new Date(Date.UTC(2026, 11, 24, 23));

async function store(erResults?: { criterion: string; passed: boolean }[]) {
  const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read), mandates: readEnterpriseMandates(ENTERPRISE) });
  const T = "tests/J-50/a.spec.ts";
  await s.addNode({ id: T, graph: "exploration", kind: "test", title: T, payload: { job: "J-50" } });
  await s.addEdge({ src: T, dst: "J-50", kind: "proves" });
  await s.addEdge({ src: T, dst: "PRD-009-C1", kind: "proves" });
  for (const checkType of PRODUCT_CHECKS) await s.recordEvidence({ testNode: T, checkType, passed: true, runAt: new Date(0), commit: "a".repeat(40), runLink: "l", ...(checkType === "integration" ? { criteria: ["PRD-009-C1"] } : {}) });
  for (const r of erResults ?? []) {
    const node = `enterprise/${r.criterion}`;
    await s.addNode({ id: node, graph: "exploration", kind: "test", title: node, payload: { mandate: r.criterion.slice(0, 6) } });
    await s.addEdge({ src: node, dst: r.criterion, kind: "proves" });
    await s.recordEvidence({ testNode: node, checkType: "static", passed: r.passed, runAt: new Date(0), commit: "a".repeat(40), runLink: "l", criteria: [r.criterion] });
  }
  return s;
}

test("a product's criteria inherit the mandates in scope; guidance and not-yet-checked mandates hold nothing back", async () => {
  const pending = await store();
  // Changed 2026-12-24 with the owner's yes (ADR-0041): nothing holds another (J-161, kit 0.20.0).
  assert.deepEqual(await pending.listEdges({ kind: "inherits" }), [], "no product criterion inherits a mandate");
  assert.deepEqual([...(await mandateStatus(pending, NOW))].sort(), [["ER-001", "pending"], ["ER-002", "guidance"], ["ER-003", "pending"]]);
  assert.ok((await provenCriterionIds(pending, PRODUCT_CHECKS, NOW)).includes("PRD-009-C1"));

  const met = await store([{ criterion: "ER-001-C1", passed: true }, { criterion: "ER-003-C1", passed: true }]);
  assert.equal((await mandateStatus(met, NOW)).get("ER-001"), "met");
  assert.ok((await provenCriterionIds(met, PRODUCT_CHECKS, NOW)).includes("PRD-009-C1"));

  const leaked = await store([{ criterion: "ER-001-C1", passed: false }, { criterion: "ER-003-C1", passed: true }]);
  assert.equal((await mandateStatus(leaked, NOW)).get("ER-001"), "unmet");
  // Changed 2026-12-24 with the owner's yes (ADR-0041): nothing holds another (J-161, kit 0.20.0).
  assert.ok((await provenCriterionIds(leaked, PRODUCT_CHECKS, NOW)).includes("PRD-009-C1"), "a secret on main is ER-001's own red item");
});

test("the gate runs the mandates on each product's main", () => {
  const evidence = readFileSync(new URL("../../src/gate/job-evidence.ts", import.meta.url), "utf8");
  assert.match(evidence, /runMandateChecks\(/);
  assert.match(evidence, /checkType: "static"/);
  assert.match(readFileSync(new URL("../../src/gate/main-evidence-cli.ts", import.meta.url), "utf8"), /readEnterpriseMandates\(/);
});
