// J-196 (ADR-0049 point 5, ADR-0025): the findings of a project's jobs are answered together in the console. The owner, 2026-12-27:
// "this should work from the console". Nine of Pong's jobs waited with 12 findings, and an agent sent them back by hand.
//   src/reviewer/waiting.ts    openFindings(store, jobs, tested): each challenge of a waiting job, a job that used its tries, and, last,
//     a refused job with tries left ("advice", J-216), each with a suggested answer; settle(findings, answers): which answers hold
//   src/console/answer.ts      togetherChange(project, answers, now): one entry of enterprise/answers.json holds them all
//   src/console/mailbox.ts     Mailbox.together; src/console/front.ts POST /answers { project, answers, sha256? }
//   src/console/pusher.ts      the event { session, together: { project, answers }, sha256 }, on answer/answers-<hash>
//   src/gate/send-backs.ts     applyTogether(app, text, log); .github/workflows/apply-answers.yml: merged and applied in one run
//   src/gate/outcome-merge.ts  untilChecked: the gate looks again while a change only waits for its checks
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";
import { ANSWER_REFUSALS as A, togetherChange } from "../../src/console/answer.ts";
import { frontApp } from "../../src/console/front.ts";
import { readMailbox, tellOwner } from "../../src/console/mailbox.ts";
import { MAILBOX_SCRIPT, renderMailbox } from "../../src/console/mailbox-page.ts";
import { pusherApp } from "../../src/console/pusher.ts";
import { COOKIE_NAME, issueSession } from "../../src/console/session.ts";
import { decideAnswerPr, OUTCOME_GATE_REASONS as G, untilChecked } from "../../src/gate/outcome-merge.ts";
import { attemptRecords } from "../../src/gate/attempt-records.ts";
import { applyTogether } from "../../src/gate/send-backs.ts";
import { appOptions, BRANCH, github as product, T0 } from "../J-106/records-fake.ts";
import { GRAPH, PRD_PATH, PRODUCT } from "../J-103/tictactoe.ts";
import { PRD_NOW, RECORDS_NOW } from "../J-103/tictactoe-now.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const OWNER_ID = 14298783;
const FACTORY = "tjgionet/minimum-viable-factory";
const asFile = (...entries: unknown[]) => JSON.stringify(entries, null, 2) + "\n";

/** Tictactoe as it was: J-1 has tests, and the challenges of J-2 to J-6 wait for the owner. */
function world() {
  const g = product({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD_NOW, "tests/J-1/scaffold.test.ts": "// J-1's tests\n" } });
  g.commitRecords(RECORDS_NOW, "the records as the factory left them");
  const files = () => g.recordsFiles()!;
  const status = { stateFile: async (f: string) => files()[`state/${f}`], actionsRuns: async () => [], productFile: async (f: string) => (f === "graph.md" ? GRAPH : f === PRD_PATH ? PRD_NOW : undefined), hasTests: async (j: string) => j === "J-1" };
  const box = () => readMailbox({ list: async () => [PRODUCT], budgets: async () => [{ product: PRODUCT, monthlyUsd: 10, from: "2026-12", approvedBy: "owner", reason: "r", on: "2026-12-01" }], rules: async () => ({ mandates: [], owners: new Map(), waivers: [] }), open: () => ({ status }), failed: (e: unknown) => assert.fail(String(e)) } as any, T0);
  const nodes = (kind: string) => files()["state/nodes.jsonl"]!.split("\n").filter((l) => l !== "").map((l) => JSON.parse(l)).filter((l) => l.node?.kind === kind).map((l) => l.node.payload);
  const findings = async () => (await box()).together?.find((t) => t.project === PRODUCT)?.findings ?? [];
  return { g, box, nodes, findings };
}
type Finding = Awaited<ReturnType<ReturnType<typeof world>["findings"]>>[number];
const say = (f: Finding, answer = "answer", reason = `Settled for ${f.job}`) => ({ job: f.job, finding: f.id, answer, reason });
const entry = (answers: unknown) => { const c = togetherChange(PRODUCT, answers, T0); assert.ok(c.ok, JSON.stringify(c)); return c; };

test("a project's waiting jobs are shown together, each finding with a suggested answer made ready", async () => {
  const w = world(), m = await w.box(), all = await w.findings();
  assert.deepEqual([...new Set(all.map((f) => f.job))], ["J-2", "J-3", "J-4", "J-5", "J-6"]);
  assert.ok(all.length > 5, "a job with several findings has each of them");
  for (const f of all) assert.ok(f.kind === "challenge" && f.title !== "" && f.text !== "" && f.suggested.length <= 1000 && f.suggested.startsWith("Change the criteria to settle this: "));
  const page = renderMailbox(m);
  assert.equal((page.match(/<form data-together=/g) ?? []).length, 1);
  assert.equal((page.match(/Confirm them all/g) ?? []).length, 1);
  assert.deepEqual([...page.matchAll(/data-finding="([0-9a-f]{32})"/g)].map((x) => x[1]), all.map((f) => f.id));
  assert.equal((page.match(/<option value="answer" selected>/g) ?? []).length, all.length);
  assert.ok(page.indexOf("data-together") < page.indexOf("<details>") && page.indexOf("<details>") < page.indexOf("data-entry"), "one at a time is still possible, after");
  assert.ok(!/<(script|img)/.test(renderMailbox({ entries: [], unread: [], together: [{ project: PRODUCT, findings: [{ ...all[0]!, text: "<img src=x>", suggested: "</textarea><script>" }] }] })));
  new vm.Script(MAILBOX_SCRIPT);
});

test("a refused job with tries left can be advised, and waits for no one", async () => {
  const w = world();
  assert.ok((await attemptRecords(appOptions(w.g)).refused({ repository: PRODUCT, job: "J-1", reason: "check_failed", detail: "the ball stops", pr: `https://github.com/${PRODUCT}/pull/7` } as any)).ok);
  const m = await w.box(), f = (await w.findings()).at(-1)!;
  assert.deepEqual([f.job, f.kind], ["J-1", "advice"]);
  assert.match(f.text, /Refused 1 time\..*the ball stops/);
  assert.match(f.suggested, /^Fix this first: .*the ball stops/);
  assert.ok(!m.entries.some((e) => e.subject === "J-1"), "nothing waits for the owner");
  const mail: string[] = [];
  await tellOwner({ mailbox: { ...m, entries: [] }, told: { read: async () => ({ keys: [], version: 0 }), write: async () => true }, send: async (s) => void mail.push(s), url: "https://c/", log: () => {} });
  assert.deepEqual(mail, []);
  assert.match(renderMailbox(m), new RegExp(`data-finding="${f.id}"[\\s\\S]*?<option value="leave" selected>`));
  const text = asFile(entry([say(f, "answer", "Keep it moving")]).entry);
  assert.deepEqual((await applyTogether(appOptions(w.g), text, () => {})).failed, []);
  assert.deepEqual(w.nodes("advice").map((p) => [p.jobId, p.by, p.reason]), [["J-1", "tjgionet", "Keep it moving"]]);
  const head = w.g.world.refs[BRANCH];
  await applyTogether(appOptions(w.g), text, () => {});
  assert.equal(w.g.world.refs[BRANCH], head, "applied once");
});

function front(w: ReturnType<typeof world>) {
  const sent: any[] = [];
  const deps: any = {
    config: { ownerId: OWNER_ID, clientId: "Iv1.x", repository: FACTORY, modelId: "m" }, secrets: async () => ({ signingKey: KEY, clientSecret: "s".repeat(32) }),
    drafts: { get: async () => undefined, put: async () => {} }, states: { consume: async () => true }, model: () => { throw new Error("no model is called"); }, github: () => { throw new Error("GitHub is not called"); },
    now: () => T0, newId: () => "x", log: () => {}, mailbox: w.box, answer: async (r: any) => { sent.push(r); return { ok: true, pr: "https://github.com/x/y/pull/3" }; },
  };
  const session = issueSession(KEY, OWNER_ID, T0);
  const post = async (body: unknown, cookies = [`${COOKIE_NAME}=${session}`]) => {
    let head: any; let text = "";
    await frontApp(deps)({ rawPath: "/answers", rawQueryString: "", queryStringParameters: {}, cookies, headers: { "content-type": "application/json" }, isBase64Encoded: false, body: JSON.stringify(body), requestContext: { http: { method: "POST", path: "/answers" } } }, (h: any) => { head = h; return { write: (c: string) => { text += c; }, end: () => {} }; });
    return { status: head.statusCode as number, ...(() => { try { return JSON.parse(text); } catch { return {}; } })() };
  };
  return { post, sent, session };
}

test("they are confirmed once, by the owner, as the one change that was shown", async () => {
  const w = world(), f = front(w), all = await w.findings();
  const answers = all.map((x, i) => say(x, i === 0 ? "dismiss" : "answer"));
  const shown = await f.post({ project: PRODUCT, answers });
  assert.deepEqual([shown.status, shown.path, shown.left, JSON.parse(shown.change)], [200, "enterprise/answers.json", [], { product: PRODUCT, answers, approvedBy: "owner", on: T0.toISOString().slice(0, 10) }]);
  assert.deepEqual(f.sent, []);
  assert.equal((await f.post({ project: PRODUCT, answers: answers.map((a, i) => (i === 1 ? { ...a, reason: "Another" } : a)), sha256: shown.sha256 })).reason, A.changedAfterApproval);
  assert.equal((await f.post({ project: PRODUCT, answers, sha256: shown.sha256 }, [])).status, 401);
  assert.equal((await f.post({ project: PRODUCT, answers: [{ ...answers[0], reason: " " }] })).reason, A.badReason);
  for (const bad of [[], "x", [answers[0], answers[0]], [{ ...answers[0], answer: "approve" }], [{ ...answers[0], finding: "x" }]]) assert.equal((await f.post({ project: PRODUCT, answers: bad })).reason, A.badRequest);
  assert.deepEqual(f.sent, []);
  assert.equal((await f.post({ project: PRODUCT, answers, sha256: shown.sha256 })).pr, "https://github.com/x/y/pull/3");
  assert.equal(f.sent.length, 1);
  const given: any = f.sent[0];

  const calls: any[] = [];
  const github = { openBranches: async () => [], readMain: async () => undefined, mainSha: async () => "m", createBranch: async (b: string) => void calls.push(b), putFile: async (_b: string, p: string, c: string) => void calls.push(p, c), openPr: async () => "https://github.com/x/y/pull/4" };
  const pusher = pusherApp({ signingKey: async () => KEY, ownerId: OWNER_ID, repository: FACTORY, drafts: { get: async () => undefined }, github: async () => github as any, projects: async () => github as any, now: () => T0, log: () => {} });
  assert.deepEqual(await pusher({ ...given, sha256: "0".repeat(64) }), { ok: false, reason: A.changedAfterApproval });
  assert.deepEqual(await pusher({ ...given, session: "x" }), { ok: false, reason: "no_valid_session" });
  assert.deepEqual(calls, []);
  assert.deepEqual(await pusher(given), { ok: true, pr: "https://github.com/x/y/pull/4" });
  assert.deepEqual(calls, [`answer/answers-${shown.sha256.slice(0, 32)}`, "enterprise/answers.json", asFile(JSON.parse(shown.change))]);
});

test("the gate merges one confirmation of answers, and nothing besides", () => {
  const APP = "factory-console[bot]", SHA = "c".repeat(40), id = (c: string) => c.repeat(32);
  const one = (c: string) => entry([{ job: "J-2", finding: id(c), answer: "answer", reason: "r" }, { job: "J-3", finding: id("b"), answer: "dismiss", reason: "r" }]).entry as any;
  const decide = (before: string | undefined, content: string, filename = "enterprise/answers.json") => decideAnswerPr({
    pull: { number: 9, user: { login: APP }, head: { ref: `answer/answers-${id("d")}`, sha: SHA, repo: { full_name: FACTORY } }, base: { ref: "main" } }, files: [{ filename, status: before === undefined ? "added" : "modified" }],
    commits: [{ sha: SHA, author: { login: APP }, committer: { login: "web-flow" }, commit: { verification: { verified: true } } }], content, checks: [{ name: "test", status: "completed", conclusion: "success" }], before,
  }, { appLogin: APP, repository: FACTORY, owners: new Map(), now: T0 });
  assert.deepEqual(decide(undefined, asFile(one("a"))), { merge: true });
  assert.deepEqual(decide(asFile(one("a")), asFile(one("a"), one("c"))), { merge: true });
  const no = { merge: false, reason: G.notOneAnswer };
  for (const [name, before, content, file] of [
    ["two confirmations", undefined, asFile(one("a"), one("c"))], ["an earlier one changed", asFile(one("a")), asFile(one("e"), one("c"))], ["the factory itself", undefined, asFile({ ...one("a"), product: FACTORY })],
    ["a field of its own", undefined, asFile({ ...one("a"), note: "x" })], ["an answer with a field of its own", undefined, asFile({ ...one("a"), answers: [{ ...one("a").answers[0], note: "x" }] })],
    ["not by the owner", undefined, asFile({ ...one("a"), approvedBy: "someone" })], ["another file", undefined, asFile(one("a")), "enterprise/budgets.json"],
  ] as const) assert.deepEqual(decide(before, content, file), no, name);
});

test("an answer to a finding that has changed is left out, and the others stand", async () => {
  const w = world(), f = front(w), all = await w.findings();
  const jobs = [...new Set(all.map((x) => x.job))], many = jobs.find((j) => all.filter((x) => x.job === j).length > 1)!, other = jobs.find((j) => j !== many)!;
  const of = (j: string) => all.filter((x) => x.job === j);
  const gone = { ...say(of(other)[0]!), finding: "0".repeat(32) };
  const r = await f.post({ project: PRODUCT, answers: [gone, ...of(many).map((x) => say(x))] });
  assert.deepEqual([r.ok, r.left], [true, [{ finding: gone.finding, job: other, why: "changed" }]]);
  assert.deepEqual(JSON.parse(r.change).answers, of(many).map((x) => say(x)));
  assert.equal((await f.post({ project: PRODUCT, answers: [gone] })).reason, A.entryChanged);
  const half = await f.post({ project: PRODUCT, answers: [say(of(many)[0]!), ...of(other).map((x) => say(x))] });
  assert.deepEqual([half.left, JSON.parse(half.change).answers.map((a: any) => a.job)], [[{ finding: of(many)[0]!.id, job: many, why: "unanswered" }], of(other).map(() => other)], "a job goes back only once each of its findings is answered");

  // At the gate, which looks again: one dismissed, the rest of its job answered, and one that has changed.
  const [first, ...rest] = of(many);
  const text = asFile(entry([gone, say(first!, "dismiss", "It is covered"), ...rest.map((x) => say(x))]).entry);
  const done = await applyTogether(appOptions(w.g), text, () => {});
  assert.deepEqual([done.failed, done.done.length], [[], 2]);
  assert.deepEqual(w.nodes("challenge-dismissal").filter((p) => p.reason === "It is covered").map((p) => [p.challengeId, p.by]), [[first!.challenge, "tjgionet"]]);
  const back = w.nodes("send-back").filter((p) => p.reason.includes(`Settled for ${many}`));
  assert.deepEqual(back.map((p) => p.jobId), [many]);
  assert.deepEqual([...new Set((await w.findings()).map((x) => x.job))], jobs.filter((j) => j !== many), "the others still wait");
  const head = w.g.world.refs[BRANCH];
  await applyTogether(appOptions(w.g), text, () => {});
  assert.equal(w.g.world.refs[BRANCH], head, "applied once");
  assert.deepEqual(await applyTogether(appOptions(w.g), asFile({ ...(entry(of(other).map((x) => say(x))).entry as object), on: "2026-10-01" }), () => {}), { done: [], failed: [] }, "an old one");
});

test("the answers are applied in one run, without waiting for a schedule", async () => {
  const yml = (f: string) => readFileSync(new URL(`../../.github/workflows/${f}`, import.meta.url), "utf8");
  const apply = yml("apply-answers.yml");
  assert.deepEqual(checkWorkflowText("apply-answers.yml", apply), []);
  assert.match(apply, /\non:\n  workflow_dispatch:\n\n/, "only the owner starts it");
  assert.match(apply, /uses: \.\/\.github\/workflows\/gate-outcomes\.yml[\s\S]*needs: merge[\s\S]*uses: \.\/\.github\/workflows\/send-backs\.yml/);
  assert.match(yml("send-backs.yml"), /ref: main/, "what the gate has just merged, not what this run began with");
  assert.match(MAILBOX_SCRIPT, /apply-answers\.yml/);

  const looks = [[{ number: 1, reason: G.checksPending }, { number: 2, reason: G.checksFailed }], [{ number: 1, reason: G.noTestCheck }], []];
  let n = 0, waited = 0;
  assert.deepEqual(await untilChecked(async () => ({ merged: n === 2 ? [1] : [], left: looks[n++]! }), async () => void waited++), { merged: [1], left: [] });
  assert.deepEqual([n, waited], [3, 2]);
  let looked = 0;
  await untilChecked(async () => { looked++; return { merged: [], left: [{ number: 1, reason: G.checksPending }] }; }, async () => {}, 4);
  assert.equal(looked, 4, "not for ever");
});
