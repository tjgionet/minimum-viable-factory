// J-172 (ADR-0033 point 3, ADR-0032; kit V4): the gate records a mutation run in the product's records. It informs the
// owner and blocks nothing: whether to require it stays deferred (PRD-001).
//   src/store/mutation-runs.ts mutationRuns(store) -> { commit, total, tried, noticed, invalid, missed, at }[], oldest first.
//   src/gate/mutation-records.ts mutationRecords(gateAppOptions) -> { record({ repository, report })
//     -> { ok: true, commit? } | { ok: false, reason, detail } }; MUTATION_REFUSALS { badReport: "bad_report" }; reasons
//     may also be RECORDS_REFUSALS'. The report comes from a job that ran the product's code, so it is data: anything
//     but the exact shape is refused, its counts must add up, and each path is a .ts file under src/.
//   .github/workflows/mutation.yml, started by the owner only: `run` holds no credential and no write access, since it
//     runs the product's code; `record` (factory-gate) runs none of it.
// No network calls: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MUTATION_REFUSALS, mutationRecords } from "../../src/gate/mutation-records.ts";
import { RECORDS_REFUSALS } from "../../src/gate/product-records.ts";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { childrenOf, directKeys, readLines } from "../../src/consistency/workflow-yaml.ts";
import { proofVerdict } from "../../src/proof/check.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { mutationRuns } from "../../src/store/mutation-runs.ts";
import { appOptions, BASE, FACTORY, github, GRAPH, PRD, PRD_PATH, PRODUCT, reader, writes } from "../J-106/records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const MISSED = { path: "src/main.ts", line: 12, before: "if (a >= 18) go();", after: "if (a > 18) go();" };
const REPORT = { commit: BASE, total: 9, tried: 4, noticed: 2, invalid: 1, missed: [MISSED] };

test("the gate records what a run's tests did not notice, with file and line, and proof is the same with it", async () => {
  const g = github();
  const verdict = async () => {
    const s = await productStore(JOBS, reader(g.recordsFiles()));
    const now = new Date("2026-12-20T00:00:00Z");
    return { proof: await proofVerdict(s, PRODUCT_CHECKS, now), proven: await provenJobIds(s, PRODUCT_CHECKS, now) };
  };
  const before = await verdict();
  const r = await mutationRecords(appOptions(g)).record({ repository: PRODUCT, report: REPORT });
  assert.ok(r.ok, JSON.stringify(r));
  const runs = await mutationRuns(await productStore(JOBS, reader(g.recordsFiles())));
  assert.equal(runs.length, 1);
  assert.deepEqual({ ...runs[0], at: undefined }, { ...REPORT, at: undefined });
  assert.match(runs[0]!.at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(await verdict(), before, "it blocks nothing");
});

test("a report that is not whole is refused, and nothing is written", async () => {
  const bad: [string, unknown][] = [
    ["not an object", "x"], ["no commit", { ...REPORT, commit: "main" }],
    ["counts that do not add up", { ...REPORT, noticed: 3 }], ["more tried than there are", { ...REPORT, total: 3 }],
    ["a negative count", { ...REPORT, noticed: -1, invalid: 4 }], ["not a count", { ...REPORT, total: "9" }],
    ["a field it does not know", { ...REPORT, green: true }], ["a missed change's extra field", { ...REPORT, missed: [{ ...MISSED, note: "x" }] }],
    ["a path outside src/", { ...REPORT, missed: [{ ...MISSED, path: "tests/J-1/a.test.ts" }] }],
    ["a path that climbs out", { ...REPORT, missed: [{ ...MISSED, path: "src/../graph.ts" }] }],
    ["no line", { ...REPORT, missed: [{ ...MISSED, line: 0 }] }],
    ["a line too long", { ...REPORT, missed: [{ ...MISSED, after: "x".repeat(201) }] }],
    ["two lines in one", { ...REPORT, missed: [{ ...MISSED, after: "a\nb" }] }],
  ];
  for (const [why, report] of bad) {
    const g = github();
    const r = await mutationRecords(appOptions(g)).record({ repository: PRODUCT, report: report as never });
    assert.equal(!r.ok && r.reason, MUTATION_REFUSALS.badReport, `${why}: ${JSON.stringify(r)}`);
    assert.deepEqual(writes(g), [], why);
  }
  const g = github();
  const r = await mutationRecords(appOptions(g)).record({ repository: FACTORY, report: REPORT });
  assert.equal(!r.ok && r.reason, RECORDS_REFUSALS.factoryRepository);
});

test("the job that runs the product's code holds nothing worth stealing, and the gate's job runs none of it", () => {
  const lines = readLines(readFileSync(new URL("../../.github/workflows/mutation.yml", import.meta.url), "utf8"));
  const at = (block: typeof lines, key: string) => { const k = directKeys(block).find((x) => x.key === key); assert.ok(k, key); return childrenOf(block, k.index); };
  assert.deepEqual(directKeys(at(lines, "on")).map((k) => k.key), ["workflow_dispatch"], "only the owner starts it");
  const jobs = at(lines, "jobs");
  assert.deepEqual(directKeys(jobs).map((k) => k.key), ["run", "record"]);
  const run = at(jobs, "run"), record = at(jobs, "record");
  assert.deepEqual(directKeys(at(run, "permissions")).map((k) => `${k.key}: ${k.value}`), ["contents: read"]);
  assert.ok(!directKeys(run).some((k) => k.key === "environment"));
  assert.doesNotMatch(run.map((l) => l.text).join("\n"), /secrets\.|github\.token|GITHUB_TOKEN|id-token|AWS_/);
  assert.equal(directKeys(record).find((k) => k.key === "environment")?.value, "factory-gate");
  assert.doesNotMatch(record.map((l) => l.text).join("\n"), /npm (?:ci|install|test|run)|playwright|repository:/);
});
