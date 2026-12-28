// J-193 (ADR-0053): an approved outcome is planned, reviewed and built with no other act of the owner. The owner,
// 2026-12-27: "once I approve outcomes I expect that the factory starts and continues until the budget is" used up "or
// there is an elevation that needs human review".
//
//   src/coordinator/next-step.ts   nextStep(state): { step, outcome? } or { none: why }
//   src/coordinator/stalled.ts     stalledSteps(store): the steps paid for STALL_RUNS times with nothing recorded
//   src/run/runs-control.ts        enterprise/runs.json: the owner's stop and start, the last one in force
//   src/console                    a stop button for each project; POST /answer takes it like any answer
//   .github/workflows/factory.yml  on a schedule; a project's steps run one at a time, each for the owner (J-220, ADR-0054:
//     projects run at the same time, and so do up to three jobs of one step)
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { answerChange, isOneAnswer, withAnswer, type Answer, type Question } from "../../src/console/answer.ts";
import { readMailbox } from "../../src/console/mailbox.ts";
import { renderMailbox } from "../../src/console/mailbox-page.ts";
import { nextStep } from "../../src/coordinator/next-step.ts";
import { isStopped, parseRunsDecisions } from "../../src/run/runs-control.ts";
import { decodeRunRecord, encodeRunRecord, workflowRunId } from "../../src/run/run-ledger.ts";
import { traceFileName } from "../../src/run/replay.ts";
import { followUps } from "../../src/store/follow-ups.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";

const FACTORY = "tjgionet/minimum-viable-factory";
const GAME = "acme/game";
const PLAY = "outcomes/play.md";
const NOW = new Date("2026-12-28T12:00:00Z");
const PRD = "prd/PRD-001-play.md";
const MAIN: Record<string, string> = {
  "graph.md": `# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](${PRD}) | Play | ${PLAY} |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Deal the cards |  | \`src/\` | open |\n| J-2 | Turn a card |  | \`src/\` | open |\n`,
  [PRD]: `# PRD-001: Play\n\nOutcome: ${PLAY} in ${FACTORY}, approved by the owner.\nPersonas: a player\n\n## Done when\n- Cards are dealt\n- A card turns\n\n## Jobs\n\n### J-1 Deal the cards\nRequires: none. Anchors: \`src/\`.\n\n- Seven cards are dealt [serves 1]\n\n### J-2 Turn a card\nRequires: none. Anchors: \`src/\`.\n\n- A card turns when it is tapped [serves 2]\n`,
};
const at = (minute: number) => `2026-12-28T10:${String(minute).padStart(2, "0")}:00.000Z`;
type Op = Record<string, unknown>;
const node = (id: string, kind: string, payload: Op): Op => ({ op: "node", node: { id, graph: "exploration", kind, status: "open", payload } });
const work = (role: string, minute: number, jobs = ["J-1", "J-2"]) => node(`${role}-${minute}`, "agent-work", { role, agentVersion: "a".repeat(64), jobs, what: "work", at: at(minute) });
const challenge = (job: string, minute: number): Op[] => [
  node(`c-${job}-${minute}`, "finding", { challenge: "criteria", jobId: job, missing: "what happens at the edge", why: "it is not said", criteria: [], at: at(minute) }),
  { op: "edge", edge: { src: `c-${job}-${minute}`, dst: job, kind: "challenges" } },
];
const review = (minute: number, jobs = ["J-1", "J-2"]) => node(`r-${minute}`, "review", { jobs, at: at(minute) });
const refused = (job: string, n: number) => node(`x-${job}-${n}`, "refused-attempt", { jobId: job, reason: "check_failed", detail: "a test failed", at: at(30 + n) });
const run = (role: string, minute: number, more: Op = {}): Op => ({ op: "run", run: {
  runId: `https://github.com/${FACTORY}/actions/runs/${minute}/attempts/1#${role}`, startedAt: at(minute), endedAt: at(minute), endedBy: "no-progress",
  usage: { calls: 1, tokens: 1, costUsd: 0.1 }, caps: { calls: 50, tokens: 1000, deadline: at(59) }, ...more } });

const FILE: Record<string, string> = { node: "nodes.jsonl", edge: "edges.jsonl", run: "runs.jsonl" };
const files = (ops: readonly Op[]) => (f: string) => ops.filter((o) => FILE[String(o["op"])] === f).map((o) => JSON.stringify(o) + "\n").join("");
const store = (ops: readonly Op[]) => productStore(parseProductJobs(MAIN["graph.md"]!, (p) => MAIN[p]), files(ops) as any);
const decide = async (ops: readonly Op[], o: { outcomes?: string[]; tested?: string[] } = {}) => nextStep({
  product: GAME, outcomes: o.outcomes ?? [PLAY], graph: MAIN["graph.md"], prd: (p) => MAIN[p], store: await store(ops),
  tested: async (j) => o.tested?.includes(j) === true, decided: [], now: NOW,
});
const PLANNED = [work("product-owner", 1)];
const REVIEWED = [...PLANNED, work("reviewer", 2)];

test("an approved outcome is planned, its jobs reviewed, what was challenged revised and read again, then built", async () => {
  assert.deepEqual(await nextStep({ product: GAME, outcomes: [PLAY], graph: undefined, prd: () => undefined, store: new MemoryGraphStore(), tested: async () => false, decided: [], now: NOW }), { step: "plan", outcome: PLAY });
  assert.deepEqual(await decide(PLANNED), { step: "review", outcome: PLAY });
  const challenged = [...PLANNED, ...challenge("J-1", 2), review(2), work("reviewer", 2)];
  assert.deepEqual(await decide(challenged), { step: "revise", outcome: PLAY });
  assert.deepEqual(await decide([...challenged, work("reviser", 3, ["J-1"])]), { step: "review", outcome: PLAY }, "a revised job is read again before it is revised again");
  assert.deepEqual(await decide(REVIEWED), { step: "build" }, "a review that challenged nothing is a review");
});

test("a further outcome is planned once the jobs there are built or wait, and one the owner went past is not", async () => {
  assert.deepEqual(await decide(REVIEWED, { outcomes: [PLAY, "outcomes/play-v2.md"] }), { step: "build" });
  const both = [...REVIEWED, ...[1, 2, 3, 4, 5, 6].flatMap((n) => [refused("J-1", n), refused("J-2", n)])];
  assert.deepEqual(await decide(both, { outcomes: [PLAY, "outcomes/play-v2.md"] }), { step: "plan", outcome: "outcomes/play-v2.md" });
  assert.notEqual((await decide(both, { outcomes: ["outcomes/first-try.md", PLAY] }) as { step?: string }).step, "plan", "play.md was approved after it and planned");
});

test("what waits for the owner is not started, and a job left half built holds the others", async () => {
  const used = [1, 2, 3, 4, 5, 6].map((n) => refused("J-1", n));
  assert.deepEqual(await decide([...REVIEWED, ...used]), { step: "build" }, "J-2 can still be built");
  const held = await decide([...REVIEWED, ...used], { tested: ["J-1"] }) as { none: string };
  assert.match(held.none, /J-1 has its tests on main and no code, and waits for the owner/);
  // Its two rounds of review are used, and challenges are open: the owner decides.
  const open = [...PLANNED, ...["J-1", "J-2"].flatMap((j) => challenge(j, 4)), review(2), work("reviewer", 2), work("reviser", 3), review(4), work("reviewer", 4)];
  assert.ok(["search", undefined].includes((await decide(open) as { step?: string }).step), "neither reviewed, revised nor built");
});

test("a step paid for three times that recorded nothing is not started again, and the owner is told", async () => {
  const twice = [...PLANNED, run("reviewer", 5), run("reviewer", 6)];
  assert.deepEqual(await decide(twice), { step: "review", outcome: PLAY });
  const thrice = [...twice, run("reviewer.4", 7)];
  assert.match((await decide(thrice) as { none: string }).none, /review ran 3 times and recorded nothing/);
  assert.deepEqual(await decide([...thrice, work("reviewer", 8)]), { step: "build" }, "one that the owner started by hand and that worked frees it");
  const budget = [5, 6, 7].map((m) => run("reviewer", m, { endedBy: "cap", cap: "budget", needsUsd: 1 }));
  assert.deepEqual(await decide([...PLANNED, ...budget]), { step: "review", outcome: PLAY }, "stopping at the budget is not a fault");

  const m = await mailbox(thrice, []);
  const e = m.entries.find((x) => x.kind === "stalled")!;
  assert.deepEqual([e.subject, e.answers.length, e.evidence.length], ["review", 0, 3]);
  assert.match(e.blocked, /start the step by hand/);
});

const mailbox = (ops: readonly Op[], runs: any[] | undefined) => readMailbox({
  list: async () => [GAME], budgets: async () => [{ product: GAME, monthlyUsd: 10, from: "2026-12", approvedBy: "owner", reason: "r", on: "2026-12-01" }],
  rules: async () => ({ mandates: [], owners: new Map(), waivers: [], ...(runs === undefined ? {} : { runs }) }),
  open: () => ({ status: { stateFile: async (f: string) => files(ops)(f), actionsRuns: async () => [], productFile: async (f: string) => MAIN[f], hasTests: async () => false } }),
  failed: (e) => { throw e; },
}, NOW);

test("the owner stops a project's runs in the console, and starts them again", async () => {
  const running = (await mailbox(PLANNED, [])).controls![0]!;
  assert.deepEqual([running.kind, running.title, running.answers], ["runs", "running", ["stop"]]);
  const say = (q: Question, a: Answer) => { const c = answerChange(q, a, NOW); assert.ok(c.ok); return c; };
  const stop = say(running, { answer: "stop", reason: "Look first" });
  assert.equal(stop.path, "enterprise/runs.json");
  const text = withAnswer(undefined, stop, NOW)!;
  assert.equal(isStopped(parseRunsDecisions(text), "Acme/Game"), true);
  assert.equal(isStopped(parseRunsDecisions(text), "acme/other"), false);
  assert.equal(withAnswer(text, stop, NOW), undefined, "it is stopped already");
  const check = (before: string | undefined, after: string) => isOneAnswer("runs", before, after, { factoryRepository: FACTORY, owners: new Map(), now: NOW });
  assert.equal(check(undefined, text), true, "the gate takes it");
  assert.equal(check(undefined, text.replace('"stop"', '"start"')), false, "a start of what runs changes nothing");

  const m = await mailbox(PLANNED, parseRunsDecisions(text));
  const stopped = m.controls![0]!;
  assert.deepEqual([stopped.title, stopped.answers], ["stopped", ["start"]]);
  assert.notEqual(stopped.id, running.id, "a page from before the stop answers nothing");
  assert.ok(!m.entries.some((e) => e.kind === "runs"), "it does not wait for the owner");
  const page = renderMailbox(m);
  assert.match(page, /<section id="runs">.*data-answer="start"/s);
  const after = withAnswer(text, say(stopped, { answer: "start", reason: "Go on" }), NOW)!;
  assert.equal(isStopped(parseRunsDecisions(after), GAME), false);
  assert.throws(() => parseRunsDecisions(JSON.stringify([{ product: GAME, runs: "stop" }])));
});

const wf = (f: string) => readFileSync(new URL(`../../.github/workflows/${f}.yml`, import.meta.url), "utf8");
const GUARD = `if: github.repository == '${FACTORY}' && github.actor == github.repository_owner`;

test("the factory runs on a schedule, one step at a time, and every job of every step is still the owner's only", () => {
  const main = wf("factory");
  assert.match(main, /schedule:\n\s+- cron: /);
  assert.match(main, /workflow_dispatch:/);
  const project = wf("factory-project");
  assert.match(project, /max-parallel: 1\n/);
  assert.match(project, /fail-fast: false\n/);
  assert.match(project, /group: factory-\$\{\{ inputs\.product \}\}\n/, "the paid workflows' own group would wait for itself");
  const step = wf("factory-step");
  const called = [...step.matchAll(/uses: \.\/\.github\/workflows\/([a-z-]+)\.yml/g)].map((m) => m[1]!);
  assert.deepEqual(called, ["factory-next", "product-owner", "reviewer", "product-owner-revise", "build-job", "variant-search"]);
  for (const f of ["factory", "factory-project", "factory-step", ...called]) {
    const text = wf(f);
    assert.deepEqual(checkWorkflowText(`${f}.yml`, text), [], f);
    assert.doesNotMatch(text, /secrets\.|: write-all|(contents|actions|pull-requests|issues): write/, `${f} holds no write access and no secret`);
    const jobs = text.slice(text.indexOf("\njobs:")).split(/\n(?= {2}[a-z-]+:\n)/).slice(1);
    assert.ok(jobs.length > 0);
    for (const j of jobs) assert.ok(j.includes(GUARD.slice(4)), `${f}: ${j.split("\n")[0]}`);
  }
  for (const f of called.slice(1)) {
    const text = wf(f);
    assert.match(text, /group: paid-run-\$\{\{ inputs\./, `${f}: one paid run at a time for the same work`);
    assert.match(text, /workflow_call:\n/);
    assert.match(text, /ROUND: \$\{\{ inputs\.round \}\}/);
  }
  assert.ok(existsSync(new URL("../../src/coordinator/next-step-cli.ts", import.meta.url)));
});

test("a workflow another may call still needs the owner guard, and calling one gives no job credentials of its own", () => {
  const text = (guard: string, uses: string) => `on:\n  workflow_call:\npermissions:\n  contents: read\njobs:\n  a:\n${guard}    permissions:\n      contents: read\n      id-token: write\n    ${uses}\n`;
  const rules = (t: string) => checkWorkflowText("w.yml", t).map((p) => p.rule);
  const local = "uses: ./.github/workflows/build-job.yml";
  assert.deepEqual(rules(text(`    ${GUARD}\n`, local)), []);
  assert.deepEqual(rules(text("", local)), ["missing-owner-guard"]);
  assert.ok(rules(text(`    ${GUARD}\n`, "runs-on: ubuntu-latest")).includes("id-token-scope"), "a job of its own needs its environment");
  assert.ok(rules(text(`    ${GUARD}\n`, "uses: someone/else/.github/workflows/x.yml@main")).includes("id-token-scope"), "nor another repository's workflow");
});

test("each step of one run of the factory has a run record of its own", async () => {
  const env = { GITHUB_REPOSITORY: FACTORY, GITHUB_RUN_ID: "7", GITHUB_RUN_ATTEMPT: "1" };
  const link = `https://github.com/${FACTORY}/actions/runs/7/attempts/1`;
  assert.equal(workflowRunId(env, "tests"), `${link}#tests`);
  assert.equal(workflowRunId({ ...env, ROUND: "" }, "tests"), `${link}#tests`);
  assert.equal(workflowRunId({ ...env, ROUND: ".12" }, "tests"), `${link}#tests.12`);
  assert.throws(() => workflowRunId({ ...env, ROUND: "x" }, "tests"));
  assert.notEqual(traceFileName(`${link}#tests.1`), traceFileName(`${link}#tests.2`));
  const record = { runId: `${link}#tests.12`, startedAt: NOW, endedAt: NOW, endedBy: "no-progress" as const, usage: { calls: 1, tokens: 1, costUsd: 0.1 }, caps: { calls: 1, tokens: 1, deadline: NOW } };
  assert.equal(decodeRunRecord(encodeRunRecord(record)).runId, record.runId);
  const s = await store([run("tests.1", 5), run("tests.2", 6)]);
  assert.deepEqual((await followUps(s)).map((f) => f.title), ["The tests run ended with its work refused", "The tests run ended with its work refused"]);
});
