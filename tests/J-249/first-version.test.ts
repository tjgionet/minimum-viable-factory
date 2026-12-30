// J-249 (ADR-0058 points 2 and 4, ADR-0039): a first version's tests are shown to catch a broken promise. The failure that led to
// it: all of tjgionet/pong-play's tests passed, and two of its promises could still be broken unseen
// (https://github.com/tjgionet/minimum-viable-factory/pull/652).
//   In the product: tests/<job>/broken-copies.json, a list of { criterion, path, from, to }: from occurs once in the file
//     under src/, and the copy has to in its place.
//   src/measure/broken-copies.ts
//     readCopies(text) -> BrokenCopy[], or throws saying what is wrong
//     testCommand(file, criterion): runs only that criterion's test in that file
//     runCopies({ dir, commit, copies, typecheck?, timeoutMs }) -> { commit, copies: { criterion, path, result }[] }, in copies of dir.
//       "caught": the criterion's test fails. "missed": it passes. "invalid": the type check refuses the copy, so it shows nothing.
//       It throws when a test does not pass on the unchanged product.
//   src/gate/first-version.ts firstVersionRecords(gateAppOptions).record({ repository, job, report }): a report is data. Refused:
//     "bad_report"; "not_main" (another commit than main's); "unknown_job"; "not_proven" (a rule of the job is not proven on main);
//     "promise_not_shown", naming each rule with no caught copy, or with a missed one.
//   src/store/first-versions.ts firstVersions(store) -> { job, commit, copies, at }[]; the job then counts as delivered.
//   src/coordinator/next-step.ts: an outcome that starts from a version the owner liked starts nothing until one is recorded.
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRODUCT_CHECKS } from "../../src/build-job/product-jobs.ts";
import { childrenOf, directKeys, readLines } from "../../src/consistency/workflow-yaml.ts";
import { nextStep } from "../../src/coordinator/next-step.ts";
import { firstVersionRecords } from "../../src/gate/first-version.ts";
import { readCopies, runCopies, testCommand } from "../../src/measure/broken-copies.ts";
import { deliveredJobIds } from "../../src/store/deliveries.ts";
import { firstVersions } from "../../src/store/first-versions.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { appOptions, BASE, github, GRAPH, line, PRD, PRD_PATH, PRODUCT, reader, writes } from "../J-106/records-fake.ts";

const copy = (o: object = {}) => ({ criterion: "J-1#1", path: "src/a.ts", from: "a + b", to: "a - b", ...o });

test("[J-249#1] the broken copies are a whole list, each of one rule and one place under src/", () => {
  assert.deepEqual(readCopies(JSON.stringify([copy()])), [copy()]);
  const bad: [string, unknown][] = [["not a list", {}], ["an empty list", []], ["no rule", [copy({ criterion: "J-1" })]], ["outside src/", [copy({ path: "tests/J-1/a.test.ts" })]],
    ["a path that climbs out", [copy({ path: "src/../graph.md" })]], ["nothing to replace", [copy({ from: "" })]], ["no change", [copy({ to: "a + b" })]], ["a field it does not know", [copy({ note: "x" })]]];
  for (const [why, v] of bad) assert.throws(() => readCopies(JSON.stringify(v)), why);
  assert.throws(() => readCopies("not JSON"));
});

function product(tests: string) {
  const dir = mkdtempSync(join(tmpdir(), "first-"));
  mkdirSync(join(dir, "src")); mkdirSync(join(dir, "tests/J-1"), { recursive: true });
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  writeFileSync(join(dir, "src/a.ts"), "export const add = (a: number, b: number) => a + b;\nexport const one = () => 1;\n");
  writeFileSync(join(dir, "tests/J-1/a.test.ts"), `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { add, one } from "../../src/a.ts";\n${tests}`);
  return dir;
}
const STRONG = 'test("[J-1#1] adds", () => { assert.equal(add(2, 1), 3); });\n', WEAK = 'test("[J-1#2] one", () => { assert.ok(one() > 0); });\n', OTHER = 'test("[J-1#11] another", () => { assert.equal(add(2, 1), 3); });\n';
const run = (dir: string, copies: object[], typecheck?: string[]) => runCopies({ dir, commit: BASE, copies: copies as any, timeoutMs: 30_000, ...(typecheck ? { typecheck } : {}) });

test("[J-249#2] a rule's own test must fail on the copy that breaks it", async () => {
  const dir = product(STRONG + WEAK + OTHER), before = readFileSync(join(dir, "src/a.ts"), "utf8");
  const ONE = { criterion: "J-1#2", path: "src/a.ts", from: "=> 1", to: "=> 2" };
  assert.deepEqual(await run(dir, [copy(), ONE]), { commit: BASE, copies: [{ criterion: "J-1#1", path: "src/a.ts", result: "caught" }, { criterion: "J-1#2", path: "src/a.ts", result: "missed" }] });
  assert.equal(readFileSync(join(dir, "src/a.ts"), "utf8"), before, "the product itself is not changed");
  // Another rule's test that notices is no proof of this one's: J-1#2's test does not, though J-1#1's and J-1#11's do.
  assert.equal((await run(dir, [copy({ criterion: "J-1#2" })])).copies[0]!.result, "missed");
  const check = ["node", "-e", "process.exit(require('fs').readFileSync('src/a.ts','utf8').includes('a - b')?1:0)"];
  assert.equal((await run(dir, [copy()], check)).copies[0]!.result, "invalid");
  await assert.rejects(run(dir, [copy({ from: "a * b" })]), /src\/a\.ts/, "the text to replace is not there");
  await assert.rejects(run(dir, [copy({ from: "=>" })]), /src\/a\.ts/, "it is there twice");
  await assert.rejects(run(dir, [copy({ criterion: "J-1#3" })]), /J-1#3/, "no test names the rule");
  await assert.rejects(run(product('test("[J-1#1] adds", () => { assert.equal(add(2, 1), 4); });\n'), [copy()]), /J-1#1/, "it fails on the product as it is");
  assert.deepEqual(testCommand("tests/J-1/a.spec.ts", "J-1#1").slice(0, 4), ["npx", "playwright", "test", "tests/J-1/a.spec.ts"]);
  const pattern = new RegExp(testCommand("tests/J-1/a.spec.ts", "J-1#1").at(-1)!.replace(/^.*?=/, ""));
  assert.deepEqual(["[J-1#1] adds", "[J-1#11] another", "[J-21#1] far"].map((n) => pattern.test(n)), [true, false, false]);
});

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const JOB = JOBS[0]!, RULES = JOB.criteria.map((_, i) => `${JOB.id}#${i + 1}`);
const TEST = `tests/${JOB.id}/all.test.ts`, AT = "2026-12-19T16:07:32.000Z";
/** The product's records after its main was recorded, the test check passing or not. */
const records = (passed: boolean) => ({
  "state/nodes.jsonl": line({ op: "node", node: { id: TEST, graph: "exploration", kind: "test", title: TEST, payload: { job: JOB.id } } }),
  "state/edges.jsonl": [JOB.id, ...RULES].map((dst) => line({ op: "edge", edge: { src: TEST, dst, kind: "proves" } })).join(""),
  "state/evidence.jsonl": ["integration", "type_check"].map((checkType) => line({ op: "evidence", evidence: { testNode: TEST, checkType, passed: passed || checkType === "type_check", runAt: AT, commit: BASE, runLink: "https://github.com/x/y/actions/runs/1", summary: "s", criteria: RULES } })).join(""),
});
const CAUGHT = { commit: BASE, copies: RULES.map((criterion) => ({ criterion, path: "src/main.ts", result: "caught" })) };
async function record(report: unknown, o: { passed?: boolean; job?: string } = {}) {
  const g = github();
  g.commitRecords(records(o.passed ?? true), "records so far");
  const r: any = await firstVersionRecords(appOptions(g)).record({ repository: PRODUCT, job: o.job ?? JOB.id, report: report as never });
  return { r, g };
}

test("[J-249#3] the gate takes a first version only when every rule is proven and its test was seen to fail", async () => {
  const { r, g } = await record(CAUGHT);
  assert.equal(r.ok, true, JSON.stringify(r));
  const store = await productStore(JOBS, reader(g.recordsFiles()));
  const [v] = await firstVersions(store);
  assert.deepEqual({ job: v!.job, commit: v!.commit, copies: v!.copies }, { job: JOB.id, commit: BASE, copies: CAUGHT.copies });
  assert.ok((await deliveredJobIds(store, PRODUCT_CHECKS)).includes(JOB.id));

  const last = RULES.at(-1)!, with_ = (result: string) => ({ ...CAUGHT, copies: CAUGHT.copies.map((c) => (c.criterion === last ? { ...c, result } : c)) });
  const no: [string, unknown, object, string, RegExp?][] = [
    ["a rule with no copy", { ...CAUGHT, copies: CAUGHT.copies.slice(0, -1) }, {}, "promise_not_shown", new RegExp(`${last}\\b`)],
    ["a missed copy", with_("missed"), {}, "promise_not_shown", new RegExp(`${last}\\b`)],
    ["a missed copy beside a caught one", { ...CAUGHT, copies: [...CAUGHT.copies, { criterion: last, path: "src/main.ts", result: "missed" }] }, {}, "promise_not_shown", new RegExp(`${last}\\b`)],
    ["only a copy that shows nothing", with_("invalid"), {}, "promise_not_shown", new RegExp(`${last}\\b`)],
    ["another commit", { ...CAUGHT, commit: "d".repeat(40) }, {}, "not_main"], ["a job it does not have", CAUGHT, { job: "J-99" }, "unknown_job"],
    ["a red check", CAUGHT, { passed: false }, "not_proven"],
    ["not a report", "x", {}, "bad_report"], ["a result it does not know", with_("fine"), {}, "bad_report"], ["a field it does not know", { ...CAUGHT, green: true }, {}, "bad_report"],
  ];
  for (const [why, report, o, reason, detail] of no) {
    const x = await record(report, o);
    assert.equal(x.r.ok, false, why);
    assert.equal(x.r.reason, reason, `${why}: ${JSON.stringify(x.r)}`);
    if (detail) assert.match(x.r.detail, detail, why);
    assert.deepEqual(writes(x.g), [], why);
  }
});

test("[J-249#4] nothing is started for a project until the version its owner liked is taken", async () => {
  const text = "# Pong\n\nPersonas: a child\nRepository: acme/game\n\nA game.\n\n## Done when\n- It works\n\n## Map\n- Ball: moves\n\n## Settled\n- None found. Decided: nothing.\nTrial: played\n\n## Promises\nStarts from: a version the owner liked: the trial\n- 1: they play it\n";
  const step = async (t: string, taken: boolean) => {
    const store = new MemoryGraphStore();
    if (taken) await store.addNode({ id: "v", graph: "exploration", kind: "first-version", title: "J-1", payload: { job: "J-1", commit: BASE, copies: [], at: AT } });
    return nextStep({ product: "acme/game", outcomes: ["outcomes/pong-play.md"], graph: undefined, prd: () => undefined, store, tested: async () => false, decided: [], now: new Date(AT), promised: true, approved: () => ({ text: t, at: AT }) });
  };
  const none = await step(text, false);
  assert.ok("none" in none && /first version/.test(none.none), JSON.stringify(none));
  assert.deepEqual(await step(text, true), { step: "plan", outcome: "outcomes/pong-play.md" });
  assert.deepEqual(await step(text.replace("a version the owner liked: the trial", "tests first: money is lost; they tried one"), false), { step: "plan", outcome: "outcomes/pong-play.md" });
});

test("[J-249#5] what runs the product's code holds nothing worth stealing, and the gate's job runs none of it", () => {
  const lines = readLines(readFileSync(new URL("../../.github/workflows/first-version.yml", import.meta.url), "utf8"));
  const at = (block: typeof lines, key: string) => { const k = directKeys(block).find((x) => x.key === key); assert.ok(k, key); return childrenOf(block, k.index); };
  assert.deepEqual(directKeys(at(lines, "on")).map((k) => k.key), ["workflow_dispatch"], "only the owner starts it");
  const jobs = at(lines, "jobs"), run = at(jobs, "run"), rec = at(jobs, "record");
  assert.deepEqual(directKeys(at(run, "permissions")).map((k) => `${k.key}: ${k.value}`), ["contents: read"]);
  assert.ok(!directKeys(run).some((k) => k.key === "environment"));
  assert.doesNotMatch(run.map((l) => l.text).join("\n"), /secrets\.|github\.token|GITHUB_TOKEN|id-token|AWS_/);
  assert.equal(directKeys(rec).find((k) => k.key === "environment")?.value, "factory-gate");
  assert.doesNotMatch(rec.map((l) => l.text).join("\n"), /npm (?:ci|install|test|run)|playwright|repository:/);
});
