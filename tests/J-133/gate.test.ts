// J-133 (ADR-0042 points 1 and 4, ADR-0041): the gate keeps the tree's links honest, and the agents are told to write them.
//   src/build-job/job-patch.ts  checkJobPatch(patch, { ..., criteria }) for a tests patch, given the job's criterion
//     IDs: every named test must name at least one criterion, only the job's own, and every criterion must be named;
//     else refused with JOB_PATCH_REFUSALS.criteriaTags ("criteria_tags"). A patch with no named test is left to the
//     other checks. Without criteria, nothing changes.
//   src/gate/main-reports.ts  mainEvidence({ ..., criteria }) puts each file's named criteria on its integration record.
//   src/gate/job-evidence.ts  recordMain and record read each recorded test file at the commit and pass its criteria.
//   src/gate/test-change.ts  checkTestChange: names are compared without criterion tags; a file changed only by adding
//     or changing criterion tags is allowed by rule "criterion-tags"; a removed file whose every test names only
//     replaced criteria (facts.replacedCriteria) is allowed by rule "retired".
//   src/product-owner/product-owner.ts  checkServes(proposal, doneWhen) refuses (bad_proposal) a criterion that names
//     no line or a line the outcome does not have; the product owner's rules ask for "serves N".
//   src/build-job/build-job.ts  the test writer's instructions ask each test to name its criteria, "[J-n#m]".
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkJobPatch, JOB_PATCH_REFUSALS, type JobPatch } from "../../src/build-job/job-patch.ts";
import { mainEvidence } from "../../src/gate/main-reports.ts";
import { checkTestChange, type TestChangeFacts } from "../../src/gate/test-change.ts";
import { checkServes, REFUSALS, PRODUCT_OWNER_PLANNING_RULES, type Proposal } from "../../src/product-owner/product-owner.ts";
import { TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";

const PRODUCT = "tjgionet/tictactoe";
const CTX = { factoryRepository: "tjgionet/minimum-viable-factory", granted: [PRODUCT], anchors: ["src/"] };
const patch = (content: string): JobPatch => ({
  repository: PRODUCT, job: "J-33", stage: "tests", baseSha: "a".repeat(40), title: "J-33: tests",
  files: [{ path: "tests/J-33/fit.spec.ts", content }],
});
const spec = (...names: string[]) => `import { test } from '@playwright/test';\n${names.map((n) => `test('${n}', async () => {});`).join("\n")}\n`;
const CRITERIA = ["J-33#1", "J-33#2"];

test("a tests patch names its job's criteria: each test at least one, only its own, and every criterion", () => {
  assert.deepEqual(checkJobPatch(patch(spec("fits [J-33#1]", "no overflow [J-33#2]")), { ...CTX, criteria: CRITERIA }), { ok: true });
  // Changed 2026-12-24 with the owner's yes (ADR-0041): one test per criterion (J-155, kit 0.19.0), so a test naming two is refused.
  assert.match((checkJobPatch(patch(spec("fits and no overflow [J-33#1, J-33#2]")), { ...CTX, criteria: CRITERIA }) as { detail: string }).detail, /one test per criterion/);
  for (const [names, why] of [
    [["fits [J-33#1]", "no overflow"], /no overflow/],
    [["fits [J-33#1]", "no overflow [J-32#2]"], /J-32#2/],
    [["fits [J-33#1]", "also fits [J-33#1]"], /J-33#2/],
    [["fits [J-33#1]", "no overflow [J-33#9]"], /J-33#9/],
  ] as const) {
    const r = checkJobPatch(patch(spec(...names)), { ...CTX, criteria: CRITERIA });
    assert.equal(r.ok, false, names.join(" | "));
    assert.equal((r as any).reason, JOB_PATCH_REFUSALS.criteriaTags);
    assert.match((r as any).detail, why);
  }
  assert.equal(JOB_PATCH_REFUSALS.criteriaTags, "criteria_tags");
  assert.deepEqual(checkJobPatch(patch(spec("no overflow")), CTX), { ok: true }, "no criteria given: unchanged");
});

test("main's evidence carries each file's named criteria on its integration record only", () => {
  const ev = mainEvidence({
    jobs: [{ id: "J-33", anchors: ["src/"] }], testFiles: ["tests/J-33/fit.spec.ts", "tests/J-33/old.spec.ts"], commit: "b".repeat(40),
    test: { passed: true, link: "https://x/1", at: new Date(0) }, typecheck: { passed: true, link: "https://x/2", at: new Date(0) },
    criteria: new Map([["tests/J-33/fit.spec.ts", ["J-33#1", "J-33#2"]], ["tests/J-33/old.spec.ts", []]]),
  });
  const integ = (f: string) => ev.find((e) => e.testNode === f && e.checkType === "integration")!;
  assert.deepEqual(integ("tests/J-33/fit.spec.ts").criteria, ["J-33#1", "J-33#2"]);
  assert.deepEqual(integ("tests/J-33/old.spec.ts").criteria, []);
  assert.ok(ev.filter((e) => e.checkType === "type_check").every((e) => e.criteria === undefined));
  const without = mainEvidence({ jobs: [{ id: "J-33", anchors: [] }], testFiles: ["tests/J-33/fit.spec.ts"], commit: "b".repeat(40), test: { passed: true, link: "l", at: new Date(0) } });
  assert.equal(without[0]!.criteria, undefined);

  const src = readFileSync(new URL("../../src/gate/job-evidence.ts", import.meta.url), "utf8");
  assert.match(src, /testCriteria\(/, "the gate reads the names from the files");
  assert.ok((src.match(/criteria:/g) ?? []).length >= 2, "both recordMain and record pass criteria");
});

const FACTS: TestChangeFacts = { prds: [], proven: new Set(["J-7", "J-33"]), everPassed: new Set(["J-7", "J-33"]), typeErrors: new Set(), flaky: new Set() };

test("adding criterion tags to a locked test is allowed by rule; any other change still waits", () => {
  const before = spec("fits before the first move", "no overflow");
  const after = spec("fits before the first move [J-33#1]", "no overflow [J-33#2]");
  const r = checkTestChange([{ path: "tests/J-33/fit.spec.ts", status: "modified", before, after }], FACTS);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal((r as any).rules[0].rule, "criterion-tags");

  const changed = after.replace("async () => {}", "async () => { expect(1).toBe(1); }");
  assert.equal(checkTestChange([{ path: "tests/J-33/fit.spec.ts", status: "modified", before, after: changed }], FACTS).ok, false);
});

test("a test file whose every test proves only replaced criteria is retired by rule", () => {
  const before = spec("title visible [J-7#1]", "title visible later [J-7#1]");
  const facts = { ...FACTS, replacedCriteria: new Set(["J-7#1"]) };
  const r = checkTestChange([{ path: "tests/J-7/title.spec.ts", status: "removed", before }], facts);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal((r as any).rules[0].rule, "retired");
  const mixed = spec("title visible [J-7#1]", "board shows [J-7#2]");
  assert.equal(checkTestChange([{ path: "tests/J-7/title.spec.ts", status: "removed", before: mixed }], facts).ok, false);
  const untagged = spec("title visible");
  assert.equal(checkTestChange([{ path: "tests/J-7/title.spec.ts", status: "removed", before: untagged }], facts).ok, false);
});

test("the product owner's criteria name the outcome lines they serve, and the agents are told to write the links", () => {
  const p = (criteria: string[]): Proposal => ({ repository: PRODUCT, prd: { id: "PRD-009", title: "v9" }, jobs: [{ id: "J-34", title: "t", criteria, requires: [], anchors: ["src/"] }] });
  assert.deepEqual(checkServes(p(["a [subject: x; serves 1]", "b [subject: y; serves 1, 2]"]), 2), { ok: true });
  for (const c of ["a [subject: x]", "a", "a [subject: x; serves 3]"]) {
    const r = checkServes(p([c]), 2);
    assert.equal(r.ok, false, c);
    assert.equal((r as any).reason, REFUSALS.badProposal);
  }
  assert.match(PRODUCT_OWNER_PLANNING_RULES, /serves N/);
  assert.match(TEST_WRITER_INSTRUCTIONS, /\[J-n#m\]/);
  const owner = readFileSync(new URL("../../src/product-owner/product-owner.ts", import.meta.url), "utf8");
  assert.match(owner, /checkServes\(checked\.proposal, outcome\.doneWhen\.length\)/, "the product owner's check runs it");
  for (const f of ["../../src/gate/job-writer.ts", "../../src/build-job/build-job.ts"]) {
    assert.match(readFileSync(new URL(f, import.meta.url), "utf8"), /checkJobPatch\(patch, \{[^}]*criteria:/, `${f} passes the job's criteria`);
  }
});
