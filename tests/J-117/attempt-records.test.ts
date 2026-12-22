// J-117 (PRD-001, ADR-0035 points 1 and 2): the gate records the fact with the refused attempt.
// Contract:
//   src/store/attempts.ts recordRefusedAttempt(store, { ..., fact? }) stores a fact made by attemptFact, and
//     refusedAttempts returns it as `fact`. A fact over the caps, or not of that shape, is refused (thrown), and
//     nothing is written.
//   src/gate/attempt-records.ts attemptRecords(o).refused({ ..., fact? }) passes it on; a bad fact is "bad_request".
//   src/gate/attempt-records.ts attemptFactFromGitHub(o, { repository, pr, patch, readReports }) -> AttemptFact
//     pr is the refused pull request's link and patch the refused JobPatch. It reads the pull request's head, that
//     commit's `test` and `typecheck` checks, the report of each check that did not pass (readReports, as for
//     evidence), and each changed file's content at patch.baseSha (none for a new file), and calls attemptFact.
//   src/gate/job-apply-cli.ts gathers the fact for a refusal it records, with the workflow's token for reports, and
//     still records the refusal without a fact when gathering it fails.
// No network calls: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { attemptRecords, attemptFactFromGitHub } from "../../src/gate/attempt-records.ts";
import { attemptFact } from "../../src/gate/attempt-fact.ts";
import { refusedAttempts } from "../../src/store/attempts.ts";
import { productStore, parseProductJobs } from "../../src/build-job/product-jobs.ts";
import { appOptions, BASE, github, GRAPH, HEAD, PRD, PRD_PATH, PRODUCT, reader, RUN_LINK, TEST_CHECK, TYPECHECK_CHECK, TYPECHECK_LINK, writes, J1_PULL } from "../J-106/records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const BASE_SHA = BASE;
const PR = `https://github.com/${PRODUCT}/pull/6`;
const refusal = (fact?: unknown) => ({ repository: PRODUCT, job: "J-1", reason: "check_failed", detail: `check test ended failure (${PR})`, pr: PR, ...(fact === undefined ? {} : { fact }) }) as any;
const FACT = attemptFact({
  base: BASE_SHA, files: [{ path: "src/style.css", before: ".cell:hover { background: #e8e8e8; }\n", after: ".cell:hover { background: #e8e8e8; }\n.cell { color: red; }\n" }],
  test: { ok: true, files: { "unit.txt": "fail tests/J-1/scaffold.test.ts\n" } },
});
const attemptsOf = async (g: ReturnType<typeof github>) => refusedAttempts(await productStore(JOBS, reader(g.recordsFiles())), "J-1");

test("the gate records the fact with the refused attempt, and refusedAttempts returns it", async () => {
  const g = github();
  const r = await attemptRecords(appOptions(g)).refused(refusal(FACT));
  assert.ok(r.ok, JSON.stringify(r));
  const got = await attemptsOf(g);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0]!.fact, FACT);
  assert.equal(got[0]!.reason, "check_failed");
});

test("a refusal without a fact is recorded as before, with no fact", async () => {
  const g = github();
  assert.ok((await attemptRecords(appOptions(g)).refused(refusal())).ok);
  const got = await attemptsOf(g);
  assert.equal(got.length, 1);
  assert.equal(got[0]!.fact, undefined);
});

test("a fact over the caps or of the wrong shape is a bad request, and nothing is written", async () => {
  const g = github();
  for (const bad of [
    { ...FACT, diff: "x".repeat(8001) },
    { ...FACT, tests: Array.from({ length: 11 }, () => ({ file: "tests/J-1/a.spec.ts", title: "t", project: "phone", message: "m" })) },
    { ...FACT, tests: [{ file: "tests/J-1/a.spec.ts", title: "t", project: "phone", message: "m".repeat(601) }] },
    { ...FACT, typecheck: "e".repeat(2001) },
    { ...FACT, changed: "src/style.css" },
    { ...FACT, base: "" },
    { ...FACT, unitFiles: [7] },
    "a fact",
  ]) {
    const r = await attemptRecords(appOptions(g)).refused(refusal(bad));
    assert.equal(!r.ok && r.reason, "bad_request", JSON.stringify(bad).slice(0, 80));
  }
  assert.deepEqual(writes(g), []);
});

test("the gate gathers the fact from the pull request's failed checks, their reports and the base's files", async () => {
  const g = github({
    pulls: { "6": { ...J1_PULL(), merged: false, state: "open", merge_commit_sha: null } as any },
    checks: { [HEAD]: [TEST_CHECK({ conclusion: "failure" }), TYPECHECK_CHECK()] },
    main: { "graph.md": GRAPH, [PRD_PATH]: PRD, "src/style.css": ".cell:hover { background: #e8e8e8; }\n" },
  });
  const asked: [string, string][] = [];
  const fact = await attemptFactFromGitHub(appOptions(g), {
    repository: PRODUCT, pr: PR,
    patch: { repository: PRODUCT, job: "J-1", stage: "implementation", baseSha: BASE_SHA, title: "J-1 code", files: [
      { path: "src/style.css", content: ".cell:hover { background: #e8e8e8; }\n.cell { color: red; }\n" },
      { path: "src/extra.ts", content: "export {};\n" },
    ] },
    readReports: async (runLink, artifact) => {
      asked.push([runLink, artifact]);
      return { ok: true, files: { "unit.txt": "fail tests/J-1/scaffold.test.ts\n" } };
    },
  });
  assert.deepEqual(asked, [[RUN_LINK, "test-report"]], "only the failed check's report is read");
  assert.equal(fact.base, BASE_SHA);
  assert.deepEqual(fact.changed, ["src/extra.ts", "src/style.css"]);
  assert.deepEqual(fact.unitFiles, ["tests/J-1/scaffold.test.ts"]);
  assert.equal(fact.diff, "--- src/extra.ts (new)\n+export {};\n--- src/style.css\n+.cell { color: red; }");
  const contents = g.calls.filter((c) => c.method === "GET" && c.path.includes("/contents/"));
  assert.ok(contents.length >= 1 && contents.every((c) => c.query.includes(`ref=${BASE_SHA}`)), "files are read at the patch's base");
  assert.deepEqual(writes(g), [], "gathering writes nothing");
});

test("a failed type check's report is read too", async () => {
  const g = github({
    pulls: { "6": { ...J1_PULL(), merged: false, state: "open", merge_commit_sha: null } as any },
    checks: { [HEAD]: [TEST_CHECK(), TYPECHECK_CHECK({ conclusion: "failure" })] },
  });
  const asked: string[] = [];
  const fact = await attemptFactFromGitHub(appOptions(g), {
    repository: PRODUCT, pr: PR,
    patch: { repository: PRODUCT, job: "J-1", stage: "implementation", baseSha: BASE_SHA, title: "J-1 code", files: [{ path: "src/new.ts", content: "x\n" }] },
    readReports: async (runLink, artifact) => {
      asked.push(`${runLink} ${artifact}`);
      return { ok: true, files: { "typecheck.txt": "src/new.ts(1,1): error TS1128: Declaration or statement expected.\n" } };
    },
  });
  assert.deepEqual(asked, [`${TYPECHECK_LINK} typecheck-report`]);
  assert.equal(fact.typecheck, "src/new.ts(1,1): error TS1128: Declaration or statement expected.\n");
});

test("job-apply-cli gathers the fact with the workflow's token, and records the refusal even if gathering fails", () => {
  const cli = readFileSync(new URL("../../src/gate/job-apply-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /attemptFactFromGitHub\(/);
  assert.match(cli, /readRunArtifact\(/);
  assert.match(cli, /env\["GITHUB_TOKEN"\]/);
  const call = /attemptRecords\(app\)\.refused\(\{([\s\S]*?)\}\);/.exec(cli);
  assert.ok(call, "job-apply-cli records the refusal");
  assert.match(call[1]!, /\bfact\b/, "and passes the fact it gathered");
  assert.ok(cli.indexOf("attemptFactFromGitHub(") < call.index, "gathered before the refusal is recorded");
  assert.match(cli.slice(cli.indexOf("attemptFactFromGitHub("), call.index), /catch/, "a failure to gather is caught, so the refusal is still recorded");
});
