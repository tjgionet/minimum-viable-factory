// J-165 (ADR-0045 points 5 to 7, ADR-0047 point 5; kit 0.20.0): the architecture decisions that bind products are
// checked on every product's main, as the enterprise requirements are (J-137), each met or unmet as itself.
// Why: J-137 set out to hold both; only enterprise/ was read, so no product's proof ever showed a binding ADR.
//   An ADR with "Binds: products" has a section "## On products": criteria a product's files can show,
//     "- ADR-0027-C2 <text> [check: <name>]", and concepts for what they cannot, "- ADR-0041-K1 <text>".
//   src/enterprise/architecture.ts readArchitectureMandates(dir) -> EnterpriseMandate[] of the binding ADRs, in ID
//     order, status "in-force". It throws, naming the ADR, on a binding ADR whose section is missing or empty, an ID
//     not of that ADR, an ID its "## Criteria" already uses, or a check not in MANDATE_CHECKS.
//   src/enterprise/mandates.ts MANDATE_CHECKS gains, each over a product's files:
//     "dependencies-pinned"  every dependency has an exact version, and the lockfile holds that version from the npm
//                            registry with its integrity; a product with no package.json, or no dependencies, passes.
//     "product-graph"        graph.md and at least one prd/ file are there.
//     "no-agentic-workflow"  no workflow names a model provider.
//     "browser-tests"        a product with a page (an .html file outside tests/) has pinned Playwright, a start script
//                            and at least one tests/J-n/*.spec.ts; one with no page passes.
//     "type-check"           a product with TypeScript has a CI job named typecheck, a typecheck script and a strict
//                            tsconfig.json; one with none passes.
//   src/build-job/product-jobs.ts productStore(…, { mandates }) holds them in the graph "adr", kind "decision".
//   src/proof/tree.ts mandateStatus reports them beside the enterprise mandates; so the proof check lists an unmet one.
//   src/gate/main-evidence-cli.ts, src/proof/product-verdict.ts read them.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readArchitectureMandates } from "../../src/enterprise/architecture.ts";
import { MANDATE_CHECKS } from "../../src/enterprise/mandates.ts";
import { outcomeLines, parseProductJobs, PRODUCT_CHECKS, productStore, sourceCriteria } from "../../src/build-job/product-jobs.ts";
import { mandateStatus } from "../../src/proof/tree.ts";
import { proofVerdict } from "../../src/proof/check.ts";

const ROOT = new URL("../../", import.meta.url);
const ADR = new URL("adr/", ROOT).pathname;
const NOW = new Date(Date.UTC(2026, 11, 26, 23));

function adrDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "j165-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
const adr = (id: string, o: { binds?: boolean; on?: string; criteria?: string } = {}) =>
  `# ${id}: Title of ${id}\n\nStatus: Accepted.\n\nFixes: something\n${o.binds === false ? "" : "Binds: products\n"}\n## Criteria\n${o.criteria ?? ""}\n${o.on === undefined ? "" : `\n## On products\n\n${o.on}\n`}`;

test("every factory ADR that binds products says what is checked on them", () => {
  const binding = readdirSync(ADR).filter((f) => /^Binds:\s*products\s*$/im.test(readFileSync(join(ADR, f), "utf8"))).map((f) => f.slice(0, 8)).sort();
  const m = readArchitectureMandates(ADR);
  assert.deepEqual(m.map((x) => x.id), binding);
  for (const x of m) assert.ok(x.criteria.length + x.concepts.length > 0, x.id);
  assert.deepEqual(m.flatMap((x) => x.criteria.map((c) => `${x.id} ${c.check}`)), [
    "ADR-0009 dependencies-pinned", "ADR-0009 packages-verified", "ADR-0022 product-graph", "ADR-0022 no-agentic-workflow", "ADR-0024 browser-tests", "ADR-0027 type-check",
  ]);
});

test("only an ADR that binds products is read, and one that cannot be read is refused by name", () => {
  const good = adr("ADR-9001", { on: "- ADR-9001-C2 Pinned [check: dependencies-pinned]\n- ADR-9001-K1 Guidance" });
  const m = readArchitectureMandates(adrDir({ "ADR-9001-a.md": good, "ADR-9002-b.md": adr("ADR-9002", { binds: false }), "notes.md": "Binds: products" }));
  assert.deepEqual(m, [{
    id: "ADR-9001", title: "Title of ADR-9001", scope: "every-job", status: "in-force",
    criteria: [{ id: "ADR-9001-C2", text: "Pinned", check: "dependencies-pinned" }], concepts: [{ id: "ADR-9001-K1", text: "Guidance" }],
  }]);
  const bad: [string, Parameters<typeof adr>[1]][] = [
    ["no section", {}],
    ["an empty section", { on: "" }],
    ["another ADR's ID", { on: "- ADR-9002-C1 x [check: dependencies-pinned]" }],
    ["an ID its Criteria already use", { on: "- ADR-9001-C1 x [check: dependencies-pinned]", criteria: "- ADR-9001-C1 y [test: a.test.ts \"b\"]" }],
    ["an unknown check", { on: "- ADR-9001-C1 x [check: vibes]" }],
    ["a criterion with no check", { on: "- ADR-9001-C1 x" }],
  ];
  for (const [why, o] of bad) assert.throws(() => readArchitectureMandates(adrDir({ "ADR-9001-a.md": adr("ADR-9001", o) })), /ADR-9001/, why);
});

const PKG = { scripts: { start: "node src/serve.ts", typecheck: "tsc -p tsconfig.json" }, devDependencies: { "@playwright/test": "1.66.1", typescript: "7.0.2" } };
const locked = (name: string, version: string, over: Record<string, unknown> = {}) =>
  ({ [`node_modules/${name}`]: { version, resolved: `https://registry.npmjs.org/${name}/-/x-${version}.tgz`, integrity: "sha512-x", ...over } });
const LOCK = { packages: { "": {}, ...locked("@playwright/test", "1.66.1"), ...locked("typescript", "7.0.2") } };
const CI = "name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n  typecheck:\n    name: typecheck\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run typecheck\n";
const PRODUCT: Record<string, string> = {
  "graph.md": "# Graph\n", "prd/PRD-001-a.md": "# PRD-001: a\n", "index.html": "<main></main>", "src/main.ts": "export const x = 1;\n",
  "tests/J-1/a.spec.ts": "", "package.json": JSON.stringify(PKG), "package-lock.json": JSON.stringify(LOCK),
  "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }), ".github/workflows/ci.yml": CI,
};
/** The product with some files changed; undefined takes a file away. */
const files = (change: Record<string, string | undefined> = {}) =>
  Object.entries({ ...PRODUCT, ...change }).filter((e): e is [string, string] => e[1] !== undefined).map(([path, text]) => ({ path, text }));

test("each check passes a product that keeps the decision and fails one that breaks it", () => {
  const pkg = (o: object) => JSON.stringify({ ...PKG, ...o });
  const lock = (o: object) => JSON.stringify({ packages: { ...LOCK.packages, ...o } });
  const none = { "package.json": undefined, "package-lock.json": undefined };
  const cases: [string, string, Record<string, string | undefined>, boolean][] = [
    ["dependencies-pinned", "exact and locked", {}, true],
    ["dependencies-pinned", "no package.json", none, true],
    ["dependencies-pinned", "no dependencies", { "package.json": "{}", "package-lock.json": undefined }, true],
    ["dependencies-pinned", "a range", { "package.json": pkg({ devDependencies: { ...PKG.devDependencies, typescript: "^7.0.2" } }) }, false],
    ["dependencies-pinned", "a range among run-time dependencies", { "package.json": pkg({ dependencies: { left: "*" } }) }, false],
    ["dependencies-pinned", "a git address", { "package.json": pkg({ dependencies: { left: "github:a/left" } }) }, false],
    ["dependencies-pinned", "no lockfile", { "package-lock.json": undefined }, false],
    ["dependencies-pinned", "another version locked", { "package-lock.json": lock(locked("typescript", "7.0.1")) }, false],
    ["dependencies-pinned", "a locked package from elsewhere", { "package-lock.json": lock(locked("deep", "1.0.0", { resolved: "https://example.com/deep.tgz" })) }, false],
    ["dependencies-pinned", "a locked package with no integrity", { "package-lock.json": lock(locked("deep", "1.0.0", { integrity: undefined })) }, false],
    ["dependencies-pinned", "a package.json that is not JSON", { "package.json": "{" }, false],
    ["product-graph", "its graph and a PRD", {}, true],
    ["product-graph", "no graph.md", { "graph.md": undefined }, false],
    ["product-graph", "no PRD", { "prd/PRD-001-a.md": undefined }, false],
    ["no-agentic-workflow", "its own checks only", {}, true],
    ["no-agentic-workflow", "no workflow", { ".github/workflows/ci.yml": undefined }, true],
    ["no-agentic-workflow", "a model in a workflow", { ".github/workflows/x.yaml": "jobs:\n  a:\n    steps:\n      - uses: anthropics/claude-code-action@v1\n" }, false],
    ["no-agentic-workflow", "a model reached through AWS", { ".github/workflows/x.yml": "jobs:\n  a:\n    steps:\n      - run: aws bedrock-runtime invoke-model\n" }, false],
    ["browser-tests", "a page with browser tests", {}, true],
    ["browser-tests", "no page", { ...none, "index.html": undefined, "tests/J-1/a.spec.ts": undefined }, true],
    ["browser-tests", "a page used only by a test", { ...none, "index.html": undefined, "tests/J-1/page.html": "", "tests/J-1/a.spec.ts": undefined }, true],
    ["browser-tests", "no browser test", { "tests/J-1/a.spec.ts": undefined }, false],
    ["browser-tests", "no Playwright", { "package.json": pkg({ devDependencies: { typescript: "7.0.2" } }) }, false],
    ["browser-tests", "no start command", { "package.json": pkg({ scripts: { typecheck: "tsc" } }) }, false],
    ["type-check", "checked in CI", {}, true],
    ["type-check", "no TypeScript", { ...none, "src/main.ts": undefined, "tests/J-1/a.spec.ts": undefined, "tsconfig.json": undefined, ".github/workflows/ci.yml": undefined }, true],
    ["type-check", "no CI job named typecheck", { ".github/workflows/ci.yml": CI.replaceAll("typecheck:", "lint:").replace("name: typecheck", "name: lint") }, false],
    ["type-check", "the job is only a comment", { ".github/workflows/ci.yml": "jobs:\n  test:\n    runs-on: ubuntu-latest\n#  typecheck:\n#    name: typecheck\n" }, false],
    ["type-check", "no typecheck script", { "package.json": pkg({ scripts: { start: "x" } }) }, false],
    ["type-check", "not strict", { "tsconfig.json": "{}" }, false],
  ];
  for (const [check, why, change, passed] of cases) {
    const run = MANDATE_CHECKS[check];
    assert.ok(run, `${check} is a check`);
    const r = run(files(change));
    assert.equal(r.passed, passed, `${check}, ${why}: ${r.detail}`);
    assert.ok(r.detail.length > 0, `${check}, ${why}: says why`);
  }
});

const PRD = "# PRD-009: v9\n\n## Done when\n- The board fits\n\n## Criteria\n- PRD-009-C1 Board fits [subject: board fits on screen; serves 1]\n\n## Jobs\n\n### J-50 Fit\nRequires: none. Anchors: `src/`.\nPursues: PRD-009-C1.\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-009](prd/PRD-009-v9.md) | v9 | outcomes/v9.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-50 | Fit |  | `src/` | open |\n";
const read = (p: string) => (p === "prd/PRD-009-v9.md" ? PRD : undefined);

test("a broken binding decision is its own red item in the proof check, and holds no product criterion back", async () => {
  const mandates = readArchitectureMandates(adrDir({
    "ADR-9001-a.md": adr("ADR-9001", { on: "- ADR-9001-C1 Pinned [check: dependencies-pinned]" }),
    "ADR-9002-b.md": adr("ADR-9002", { on: "- ADR-9002-K1 Guidance" }),
  }));
  const verdict = async (passed?: boolean) => {
    const s = await productStore(parseProductJobs(GRAPH, read), undefined, { lines: outcomeLines(GRAPH, read), criteria: sourceCriteria(GRAPH, read), mandates });
    const prove = async (node: string, criterion: string, checks: readonly string[], ok: boolean) => {
      await s.addNode({ id: node, graph: "exploration", kind: "test", title: node, payload: {} });
      await s.addEdge({ src: node, dst: criterion, kind: "proves" });
      for (const checkType of checks) await s.recordEvidence({ testNode: node, checkType: checkType as never, passed: ok, runAt: new Date(0), commit: "a".repeat(40), runLink: "l", criteria: [criterion] });
    };
    await prove("tests/J-50/a.spec.ts", "PRD-009-C1", PRODUCT_CHECKS, true);
    if (passed !== undefined) await prove("mandate/ADR-9001-C1", "ADR-9001-C1", ["static"], passed);
    assert.equal((await s.getNode("ADR-9001"))?.graph, "adr");
    assert.equal((await s.getNode("ADR-9001"))?.kind, "decision");
    return { status: Object.fromEntries(await mandateStatus(s, NOW)), proof: await proofVerdict(s, PRODUCT_CHECKS, NOW) };
  };
  const pending = await verdict();
  assert.deepEqual(pending.status, { "ADR-9001": "pending", "ADR-9002": "guidance" });
  assert.equal(pending.proof.green, true, "not yet checked: nothing is red");
  const met = await verdict(true);
  assert.equal(met.status["ADR-9001"], "met");
  assert.equal(met.proof.green, true);
  const broken = await verdict(false);
  assert.equal(broken.status["ADR-9001"], "unmet");
  assert.deepEqual(broken.proof, { green: false, summary: ["ADR-9001 is unmet"] }, "one red item, the decision's own");
});

test("the gate checks them on each product's main, and the proof check reads them", () => {
  for (const p of ["src/gate/main-evidence-cli.ts", "src/proof/product-verdict.ts"]) {
    assert.match(readFileSync(new URL(p, ROOT), "utf8"), /readArchitectureMandates\(/, p);
  }
});
