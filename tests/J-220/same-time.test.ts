// J-220 (ADR-0054 points 1 and 2): different projects are worked on at the same time, and up to three jobs of one project.
//   src/coordinator/next-step.ts  jobsToBuild(state): the jobs a build step builds; JOBS_AT_ONCE
//   src/build-job, src/gate/job-writer.ts  any job on the frontier may be built, not only the first
//   src/store/run-id.ts           ROUND: which project of the run, which of its steps, and which job, as ".1.3.J-13"
//   .github/workflows/factory.yml calls factory-project.yml for each project at once, which does its steps one after another;
//     factory-step.yml builds each job of a step at once, with build-job.yml
// The changed lines of tests/J-176 and tests/J-193 are the old rule, one paid run at a time (ADR-0051 point 4, replaced).
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { proposeStage } from "../../src/build-job/build-job.ts";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { frontierJobs } from "../../src/coordinator/frontier.ts";
import { JOBS_AT_ONCE, jobsToBuild } from "../../src/coordinator/next-step.ts";
import { JOB_WRITER_REFUSALS, jobWriter } from "../../src/gate/job-writer.ts";
import { decodeRunRecord, encodeRunRecord, workflowRunId } from "../../src/run/run-ledger.ts";
import { traceFileName } from "../../src/run/replay.ts";
import { recordDelivery } from "../../src/store/deliveries.ts";
import { ROUND, runRole } from "../../src/store/run-id.ts";
import { appOptions, BASE, FACTORY, github, PRODUCT } from "../J-106/records-fake.ts";
import { scripted, stage, write } from "../J-113/fixture.ts";

const NOW = new Date("2026-12-28T12:00:00Z");
const PRD_PATH = "prd/PRD-001-play.md";
const JOBS = [["J-1", ""], ["J-2", ""], ["J-3", ""], ["J-4", ""], ["J-5", "J-1"]] as const;
const FILES: Record<string, string> = {
  "graph.md": `# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](${PRD_PATH}) | Play | outcomes/play.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n${JOBS.map(([j, r]) => `| ${j} | Do ${j} | ${r} | \`src/\` | open |\n`).join("")}`,
  [PRD_PATH]: `# PRD-001: Play\n\n## Done when\n- It plays\n\n## Jobs\n\n${JOBS.map(([j, r]) => `### ${j} Do ${j}\nRequires: ${r || "none"}. Anchors: \`src/\`.\n\n- ${j} is done\n`).join("\n")}`,
};
const store = () => productStore(parseProductJobs(FILES["graph.md"]!, (p) => FILES[p]));
const choose = async (o: { tested?: string[]; store?: Awaited<ReturnType<typeof store>> } = {}) =>
  jobsToBuild({ store: o.store ?? await store(), now: NOW, tested: async (j) => o.tested?.includes(j) === true });

test("a step builds up to three jobs whose requirements are delivered", async () => {
  assert.equal(JOBS_AT_ONCE, 3);
  assert.deepEqual(await choose(), ["J-1", "J-2", "J-3"]);
  const s = await store();
  await recordDelivery(s, { stage: "tests", job: "J-2", pr: `https://github.com/${PRODUCT}/pull/2`, mergedAt: NOW, held: { commit: "b".repeat(40), sha256: "2" } });
  assert.deepEqual(await choose({ store: s }), ["J-1", "J-2", "J-3"], "accepted tests that wait off main stop no other job");
});

test("a job that makes main fail is built alone, before the others", async () => {
  assert.deepEqual(await choose({ tested: ["J-3"] }), ["J-3"], "its tests are on main and its code is not");
  const s = await store();
  await recordDelivery(s, { stage: "implementation", job: "J-2", pr: `https://github.com/${PRODUCT}/pull/2`, mergedAt: NOW });
  assert.ok((await frontierJobs(s, PRODUCT_CHECKS, NOW)).includes("J-2"), "delivered, and its work does not hold");
  assert.deepEqual(await choose({ store: s }), ["J-2"]);
});

const snapshot = { sha: BASE, paths: Object.keys(FILES), read: (p: string) => FILES[p] };
const testsOf = (job: string) => ({ files: [{ path: `tests/${job}/a.test.ts`, content: `import { test } from 'node:test';\ntest('done [${job}#1]', () => {});\n` }] });

test("an agent builds the job it is given, if that can be built now", async () => {
  const build = (job: string) => proposeStage({ ...stage({ stage: "tests", snap: snapshot as any, model: scripted([write(testsOf(job))]).fn }), job });
  const third = await build("J-3");
  assert.ok(third.ok && third.status === "proposed" && third.job === "J-3", JSON.stringify(third).slice(0, 300));
  const waits = await build("J-5");
  assert.ok(!waits.ok && waits.reason === "not_on_frontier", "J-1, which it requires, is not delivered");
});

test("the gate takes any job that can be built now, and no other", async () => {
  const patch = (job: string) => ({ repository: PRODUCT, job, stage: "tests" as const, baseSha: BASE, title: `${job}: tests`, ...testsOf(job) });
  const g = github({ main: FILES });
  assert.match(await jobWriter(appOptions(g)).apply(patch("J-3")), /\/pull\/9$/);
  await assert.rejects(jobWriter(appOptions(github({ main: FILES }))).apply(patch("J-5")), (e: any) => e.reason === JOB_WRITER_REFUSALS.notOnFrontier);
});

test("every project, step and job of one run of the factory has a run record and a trace of its own", () => {
  const env = { GITHUB_REPOSITORY: FACTORY, GITHUB_RUN_ID: "7", GITHUB_RUN_ATTEMPT: "1" };
  const rounds = [".1.2.J-3", ".1.2.J-13", ".1.12.J-3", ".2.2.J-3", ".1.2"];
  const ids = rounds.map((round) => workflowRunId({ ...env, ROUND: round }, "tests"));
  assert.equal(new Set(ids.map(traceFileName)).size, rounds.length);
  for (const runId of ids) {
    assert.equal(runRole(runId), "tests");
    const record = { runId, startedAt: NOW, endedAt: NOW, endedBy: "no-progress" as const, usage: { calls: 1, tokens: 1, costUsd: 0.1 }, caps: { calls: 1, tokens: 1, deadline: NOW } };
    assert.equal(decodeRunRecord(encodeRunRecord(record)).runId, runId);
  }
  for (const bad of ["1", ".0", ".1.2.3", ".J-", ".1.J-3.2", ".1.2.J-3/x", "\n.1"]) assert.ok(!ROUND.test(bad), JSON.stringify(bad));
});

test("the workflows run projects and a step's jobs at the same time, and a project's steps one after another", () => {
  const wf = (f: string) => readFileSync(new URL(`../../.github/workflows/${f}.yml`, import.meta.url), "utf8");
  const [factory, project, step, build, next] = ["factory", "factory-project", "factory-step", "build-job", "factory-next"].map(wf) as [string, string, string, string, string];
  assert.match(factory, /project: \$\{\{ fromJSON\(needs\.look\.outputs\.projects\) \}\}/);
  assert.match(factory, /needs\.look\.outputs\.projects != '\[\]'/, "with none, nothing is started");
  assert.doesNotMatch(factory, /max-parallel|^concurrency:/m, "no project waits for another");
  assert.match(factory, /round: "\.\$\{\{ matrix\.project\.n \}\}"/);
  assert.match(project, /uses: \.\/\.github\/workflows\/factory-step\.yml/);
  assert.match(project, /round: "\$\{\{ inputs\.round \}\}\.\$\{\{ matrix\.round \}\}"/);
  const job = step.slice(step.indexOf("\n  build:\n"), step.indexOf("\n  search:\n"));
  assert.match(job, /job: \$\{\{ fromJSON\(needs\.next\.outputs\.jobs\) \}\}/);
  assert.match(job, /fail-fast: false/, "one that is refused does not stop the others");
  assert.doesNotMatch(job, /max-parallel/);
  assert.match(job, /round: "\$\{\{ inputs\.round \}\}\.\$\{\{ matrix\.job \}\}"/);
  assert.match(build, /group: paid-run-\$\{\{ inputs\.product \}\}-\$\{\{ inputs\.job \}\}\n/);
  assert.match(build.slice(build.indexOf("\n  tests:\n"), build.indexOf("\n  merge-tests:\n")), /JOB: \$\{\{ inputs\.job \}\}/);
  assert.match(next, /PRODUCT: \$\{\{ inputs\.product \}\}/);
});
