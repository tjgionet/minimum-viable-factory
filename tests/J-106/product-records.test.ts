// J-106: a product's records live in its own repository, on its records branch, and only the gate writes them
// (ADR-0022 points 3 and 6, ADR-0004, PRD-002 J-201 and J-202, PRD-001 J-104).
//   - Where: state/<file>.jsonl, the same JSON Lines the factory's file store writes, on the branch "factory-state"
//     of the product repository, never its main and never this factory repository.
//   - Appending is a compare-and-swap on the branch head: one commit whose parent is the head that was read; the branch
//     is created only if absent and moved only as a fast-forward, never forced. If another writer moved it first, the
//     append is computed again from the new head, so both records survive; if it keeps moving, nothing is written.
//   - A record that breaks the store's rules is never committed.
//   - A product's store is its jobs from graph.md, then its records. The graph is the only source of jobs: records that
//     add a job, set a job's status, add a requires edge, or name a job the graph does not have are refused.
//   - The frontier reads the records: once J-1 is proven by recorded evidence, J-2 is next; a challenged job is skipped.
//   - The gate writes them only through its app: never with an app installed on all repositories, never into this
//     factory repository, never into a repository the app is not installed on, with a token limited to the one
//     repository (contents write, pull requests write, checks read).
// No network calls: GitHub is faked (tests/J-106/records-fake.ts). Locked once merged (ADR-0005).
//
// The implementation exports:
//   src/store/github-records.ts
//     RECORDS_BRANCH ("factory-state")
//     readRecords(call) -> { head?, tree?, texts: Map<file, text> }         call(path, init?) is one repository's API
//     appendRecords(call, { open(read) -> store, change(store) -> T, message, attempts? }) -> { result, commit?, records }
//     githubApiCall(fetch, repository) -> call                              reads with no credential
//   src/build-job/product-jobs.ts
//     productStore(jobs, read?) -> store; nextProductJob(jobs, now, read?) -> { job, brief } | undefined
//     PRODUCT_CHECKS (["integration"]), PRODUCT_CHECK_TYPES ({ test: "integration" })
//   src/gate/product-records.ts
//     productRecords(gateAppOptions) -> { open(repository) -> { c, mainSha, jobs }, append(ctx, message, change) }
//     RecordsRefusal (reason), RECORDS_REFUSALS
//   src/build-job/build-job.ts  proposeStage reads ProductSnapshot.records
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendRecords, githubApiCall, readRecords, RECORDS_BRANCH } from "../../src/store/github-records.ts";
import { nextProductJob, parseProductJobs, PRODUCT_CHECKS, PRODUCT_CHECK_TYPES, productStore } from "../../src/build-job/product-jobs.ts";
import { productRecords, RECORDS_REFUSALS, RecordsRefusal } from "../../src/gate/product-records.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { proposeStage } from "../../src/build-job/build-job.ts";
import type { GraphStore } from "../../src/store/graph-store.ts";
import { appOptions, BRANCH, FACTORY, github, GRAPH, line, PRD, PRD_PATH, PRODUCT, reader, T0, writes } from "./records-fake.ts";

const JOBS = parseProductJobs(GRAPH, (p) => (p === PRD_PATH ? PRD : undefined));
const open = (read: (f: any) => string | undefined) => productStore(JOBS, read);
const repoCall = (g: ReturnType<typeof github>) => githubApiCall(g.fetch as any, PRODUCT);

// A writer that holds the repository's write token, as the gate does.
async function gateCall(g: ReturnType<typeof github>) {
  return (await productRecords(appOptions(g)).open(PRODUCT)).c.call;
}

const TEST = (id: string, job: string) => [
  { op: "node", node: { id, graph: "exploration", kind: "test", title: id, status: "open" } },
  { op: "edge", edge: { src: id, dst: job, kind: "proves" } },
];
const PASS = (id: string, at = "2026-12-19T16:07:32.000Z", passed = true) =>
  ({ op: "evidence", evidence: { testNode: id, checkType: "integration", runAt: at, passed, commit: "c".repeat(40), runLink: "https://example.invalid/run" } });
/** Records texts, by file, from records in order. */
function texts(...ops: any[]): Record<string, string> {
  const files: Record<string, string> = {};
  for (const op of ops) {
    const f = op.op === "node" || op.op === "status" ? "state/nodes.jsonl" : op.op === "edge" ? "state/edges.jsonl" : "state/evidence.jsonl";
    files[f] = (files[f] ?? "") + line(op);
  }
  return files;
}
/** A passing type check for a test node (ADR-0027, J-108): required beside its tests for the job to be proven. */
const TYPE_PASS = (id: string, at = "2026-12-19T16:07:32.000Z") =>
  ({ op: "evidence", evidence: { testNode: id, checkType: "type_check", runAt: at, passed: true, commit: "c".repeat(40), runLink: "https://example.invalid/typecheck" } });
const J1_PROVEN = texts(...TEST("tests/J-1/a.test.ts", "J-1"), PASS("tests/J-1/a.test.ts"), TYPE_PASS("tests/J-1/a.test.ts"));

test("the records branch is factory-state, and a product with none has no records", async () => {
  assert.equal(RECORDS_BRANCH, "factory-state");
  const g = github();
  const snap = await readRecords(repoCall(g));
  assert.equal(snap.head, undefined);
  assert.equal(snap.texts.size, 0);
  assert.deepEqual(writes(g), []);
});

test("the first append creates the records branch with one root commit holding state/ files, and nothing else is written", async () => {
  const g = github();
  const call = await gateCall(g);
  const r = await appendRecords(call, {
    message: "first", open,
    change: async (s) => { await s.addNode({ id: "tests/J-1/a.test.ts", graph: "exploration", kind: "test", title: "a" }); await s.addEdge({ src: "tests/J-1/a.test.ts", dst: "J-1", kind: "proves" }); return 1; },
  });
  assert.equal(r.result, 1);
  assert.equal(r.records.length, 2);
  assert.equal(g.world.refs[BRANCH], r.commit);
  assert.deepEqual(g.commits.get(r.commit!)!.parents, []);
  const files = g.recordsFiles()!;
  assert.deepEqual(Object.keys(files).sort(), ["state/edges.jsonl", "state/nodes.jsonl"]);
  assert.deepEqual(JSON.parse(files["state/edges.jsonl"]!), { op: "edge", edge: { src: "tests/J-1/a.test.ts", dst: "J-1", kind: "proves" } });
  // Only git objects and the records branch were written: main and every other branch are untouched.
  for (const w of writes(g)) assert.ok(["/git/trees", "/git/commits", "/git/refs"].some((p) => w.path.endsWith(p)), `${w.method} ${w.path}`);
  assert.equal(g.world.refs["main"], "a".repeat(40));
  const created = writes(g).find((w) => w.path.endsWith("/git/refs"))!;
  assert.equal(created.body.ref, "refs/heads/factory-state");
});

test("a later append is one commit on the head it read, keeps every earlier line, and moves the branch without force", async () => {
  const g = github();
  g.commitRecords(J1_PROVEN);
  const before = g.world.refs[BRANCH]!;
  const call = await gateCall(g);
  const r = await appendRecords(call, {
    message: "second", open,
    change: async (s) => s.recordEvidence({ testNode: "tests/J-1/a.test.ts", checkType: "integration", runAt: T0, passed: true, commit: "d".repeat(40), runLink: "https://example.invalid/2" }),
  });
  assert.deepEqual(g.commits.get(r.commit!)!.parents, [before]);
  assert.equal(g.commits.get(r.commit!)!.message, "second");
  const ev = g.recordsFiles()!["state/evidence.jsonl"]!;
  assert.ok(ev.startsWith(J1_PROVEN["state/evidence.jsonl"]!), "the earlier line is kept, first");
  assert.equal(ev.trim().split("\n").length, J1_PROVEN["state/evidence.jsonl"]!.trim().split("\n").length + 1);
  assert.equal(g.recordsFiles()!["state/nodes.jsonl"], J1_PROVEN["state/nodes.jsonl"]);
  const moved = writes(g).filter((w) => w.method === "PATCH");
  assert.equal(moved.length, 1);
  assert.deepEqual(moved[0]!.body, { sha: r.commit, force: false });
});

test("a change that writes nothing commits nothing", async () => {
  const g = github();
  g.commitRecords(J1_PROVEN);
  const r = await appendRecords(await gateCall(g), { message: "none", open, change: async () => "same" });
  assert.equal(r.result, "same");
  assert.equal(r.commit, undefined);
  assert.deepEqual(writes(g), []);
});

test("when another writer moves the branch first, the append is computed again from the new head, and both records survive", async () => {
  const g = github();
  g.commitRecords(J1_PROVEN);
  const theirs = line({ op: "node", node: { id: "tests/J-1/b.test.ts", graph: "exploration", kind: "test", title: "b", status: "open" } });
  g.world.interfere = () => g.commitRecords({ ...g.recordsFiles()!, "state/nodes.jsonl": g.recordsFiles()!["state/nodes.jsonl"]! + theirs });
  let runs = 0;
  const r = await appendRecords(await gateCall(g), {
    message: "mine", open,
    change: async (s) => { runs++; await s.addNode({ id: "tests/J-1/c.test.ts", graph: "exploration", kind: "test", title: "c" }); },
  });
  assert.equal(runs, 2, "computed again from the new head");
  assert.equal(g.world.refused, 1, "the first move was refused as not a fast-forward");
  const nodes = g.recordsFiles()!["state/nodes.jsonl"]!;
  assert.ok(nodes.includes("tests/J-1/b.test.ts"), "the other writer's record survives");
  assert.ok(nodes.includes("tests/J-1/c.test.ts"), "this writer's record is there");
  assert.ok(nodes.startsWith(J1_PROVEN["state/nodes.jsonl"]!));
  assert.equal(g.commits.get(r.commit!)!.parents.length, 1);
});

test("two writers creating the records branch at once: the second computes again on top of the first", async () => {
  const g = github();
  g.world.interfere = () => g.commitRecords(texts(...TEST("tests/J-1/b.test.ts", "J-1")));
  await appendRecords(await gateCall(g), { message: "mine", open, change: async (s) => s.addNode({ id: "tests/J-1/c.test.ts", graph: "exploration", kind: "test", title: "c" }) });
  const nodes = g.recordsFiles()!["state/nodes.jsonl"]!;
  assert.ok(nodes.includes("tests/J-1/b.test.ts") && nodes.includes("tests/J-1/c.test.ts"));
  assert.equal(g.world.refused, 1);
});

test("if the branch keeps moving, the append gives up and writes nothing over anyone", async () => {
  const g = github();
  g.commitRecords(J1_PROVEN);
  const call = await gateCall(g);
  let n = 0;
  const keepMoving = () => { n++; g.commitRecords({ ...g.recordsFiles()!, [`state/runs.jsonl`]: "" }); g.world.interfere = keepMoving; };
  g.world.interfere = keepMoving;
  await assert.rejects(appendRecords(call, { message: "mine", open, attempts: 3, change: async (s) => s.addNode({ id: "x", graph: "exploration", kind: "test", title: "x" }) }), /factory-state/);
  assert.equal(n, 3);
  assert.ok(!(g.recordsFiles()!["state/nodes.jsonl"] ?? "").includes('"id":"x"'), "nothing of this writer's was committed");
});

test("a record that breaks the store's rules is never committed", async () => {
  const g = github();
  g.commitRecords(J1_PROVEN);
  const head = g.world.refs[BRANCH];
  await assert.rejects(appendRecords(await gateCall(g), {
    message: "bad", open,
    change: async (s) => s.recordEvidence({ testNode: "no-such-test", checkType: "integration", runAt: T0, passed: true }),
  }));
  await assert.rejects(appendRecords(await gateCall(g), {
    message: "bad", open, change: async (s) => s.addEdge({ src: "J-1", dst: "J-9", kind: "challenges" }),
  }));
  // A write the store itself allows, but the product's records may not hold: replayed before committing, it is refused.
  await assert.rejects(appendRecords(await gateCall(g), { message: "bad", open, change: async (s) => s.setStatus("J-2", "proven") }), /J-2/);
  assert.equal(g.world.refs[BRANCH], head);
  assert.deepEqual(writes(g).filter((w) => w.path.includes("/git/")), []);
});

test("a product's store is its graph's jobs, then its records; the graph alone says what the jobs are", async () => {
  const store = await productStore(JOBS, reader(J1_PROVEN));
  assert.deepEqual((await store.listNodes({ graph: "prd", kind: "job" })).map((n) => n.id), ["J-1", "J-2", "J-3"]);
  assert.deepEqual(await provenJobIds(store, PRODUCT_CHECKS, T0), ["J-1"]);
  assert.deepEqual(await productStore(JOBS).then((s) => provenJobIds(s, PRODUCT_CHECKS, T0)), []);

  const refused = [
    texts({ op: "node", node: { id: "J-9", graph: "prd", kind: "job", title: "a job the graph does not have", status: "open" } }),
    texts({ op: "node", node: { id: "J-2", graph: "exploration", kind: "test", title: "a job's ID", status: "open" } }),
    texts({ op: "status", id: "J-2", status: "proven" }),
    { ...J1_PROVEN, "state/edges.jsonl": J1_PROVEN["state/edges.jsonl"] + line({ op: "edge", edge: { src: "J-3", dst: "J-1", kind: "requires" } }) },
    texts(...TEST("tests/J-9/a.test.ts", "J-9")),
    { ...J1_PROVEN, "state/nodes.jsonl": J1_PROVEN["state/nodes.jsonl"] + line({ op: "node", node: { id: "f", graph: "exploration", kind: "finding", title: "f", status: "open" } }),
      "state/edges.jsonl": J1_PROVEN["state/edges.jsonl"] + line({ op: "edge", edge: { src: "f", dst: "J-7", kind: "challenges" } }) },
    { "state/nodes.jsonl": "{not json\n" },
  ];
  for (const files of refused) await assert.rejects(productStore(JOBS, reader(files)), /jsonl:\d+/, JSON.stringify(files));
});

test("the frontier reads the records: J-1 proven by recorded evidence makes J-2 next; a failing latest run, or an open challenge, holds it", async () => {
  assert.equal((await nextProductJob(JOBS, T0))?.job.id, "J-1");
  assert.equal((await nextProductJob(JOBS, T0, reader({})))?.job.id, "J-1");
  const next = await nextProductJob(JOBS, T0, reader(J1_PROVEN));
  assert.equal(next?.job.id, "J-2");
  assert.equal(next?.brief.jobId, "J-2");

  const failedLater = { ...J1_PROVEN, "state/evidence.jsonl": J1_PROVEN["state/evidence.jsonl"] + line(PASS("tests/J-1/a.test.ts", "2026-12-19T17:00:00.000Z", false)) };
  assert.equal((await nextProductJob(JOBS, T0, reader(failedLater)))?.job.id, "J-1");

  const challenged = {
    "state/nodes.jsonl": J1_PROVEN["state/nodes.jsonl"] + line({ op: "node", node: { id: "f", graph: "exploration", kind: "finding", title: "J-2: x", status: "open" } }),
    "state/edges.jsonl": J1_PROVEN["state/edges.jsonl"] + line({ op: "edge", edge: { src: "f", dst: "J-2", kind: "challenges" } }),
    "state/evidence.jsonl": J1_PROVEN["state/evidence.jsonl"]!,
  };
  assert.equal(await nextProductJob(JOBS, T0, reader(challenged)), undefined, "J-2 is challenged and J-3 requires it");
  const closed = { ...challenged, "state/nodes.jsonl": challenged["state/nodes.jsonl"] + line({ op: "status", id: "f", status: "superseded" }) };
  assert.equal((await nextProductJob(JOBS, T0, reader(closed)))?.job.id, "J-2");
});

test("a product's required checks, test and typecheck, are recorded as the proof query's required check types", () => {
  // ADR-0027 (J-108): the type check is required beside the tests.
  assert.deepEqual(PRODUCT_CHECKS, ["integration", "type_check"]);
  assert.deepEqual(PRODUCT_CHECK_TYPES, { test: "integration", typecheck: "type_check" });
});

test("the agent job's build reads the records too: with J-1 proven it proposes J-2", async () => {
  const files: Record<string, string> = { "graph.md": GRAPH, [PRD_PATH]: PRD, "tests/J-1/a.test.ts": "x" };
  let prompt = "";
  const model = async (req: { prompt: string }) => { prompt = req.prompt; return { output: JSON.stringify({ files: [{ path: "tests/J-2/board.test.ts", content: "// t\n" }] }), tokens: 1, costUsd: 0 }; };
  const r = await proposeStage({
    stage: "tests", repository: PRODUCT, factoryRepository: FACTORY,
    snapshot: { sha: "b".repeat(40), paths: Object.keys(files), read: (p) => files[p], records: reader(J1_PROVEN) },
    model: model as any, caps: { calls: 5, tokens: 100_000, costUsd: 5, deadline: new Date(Date.now() + 60_000) }, now: () => new Date(),
  });
  assert.equal(r.ok && r.status === "proposed" && r.job, "J-2", JSON.stringify(r));
  assert.ok(prompt.includes("J-2"));

  const bad = await proposeStage({
    stage: "tests", repository: PRODUCT, factoryRepository: FACTORY,
    snapshot: { sha: "b".repeat(40), paths: Object.keys(files), read: (p) => files[p], records: reader(texts({ op: "status", id: "J-1", status: "proven" })) },
    model: model as any, caps: { calls: 5, tokens: 100_000, costUsd: 5, deadline: new Date(Date.now() + 60_000) }, now: () => new Date(),
  });
  assert.equal(bad.ok, false);
  assert.equal(!bad.ok && bad.reason, "bad_product_graph");
});

test("the gate opens a product's records only through its app, never on all repositories, never this factory, never an uninstalled one", async () => {
  const cases: [Parameters<typeof github>[0], string, string, string][] = [
    [{}, FACTORY, FACTORY, RECORDS_REFUSALS.factoryRepository],
    [{}, PRODUCT, PRODUCT, RECORDS_REFUSALS.factoryRepository],
    [{ installations: [{ id: 41, selection: "all", repositories: [PRODUCT] }] }, PRODUCT, FACTORY, RECORDS_REFUSALS.allRepositories],
    [{ installations: [{ id: 41, selection: "selected", repositories: [PRODUCT, FACTORY] }] }, PRODUCT, FACTORY, RECORDS_REFUSALS.installedOnFactory],
    [{ installations: [{ id: 41, selection: "selected", repositories: ["tjgionet/other"] }] }, PRODUCT, FACTORY, RECORDS_REFUSALS.notGranted],
  ];
  for (const [world, repository, factory, reason] of cases) {
    const g = github(world);
    await assert.rejects(productRecords(appOptions(g, factory)).open(repository), (e: unknown) => e instanceof RecordsRefusal && e.reason === reason, reason);
    assert.deepEqual(writes(g), [], reason);
  }
});

test("every write to the records uses a token limited to the one product repository and to contents, pull requests and checks", async () => {
  const g = github();
  const records = productRecords(appOptions(g));
  const ctx = await records.open(PRODUCT);
  assert.equal(ctx.mainSha, "a".repeat(40));
  assert.deepEqual(ctx.jobs.map((j) => j.id), ["J-1", "J-2", "J-3"]);
  await records.append(ctx, "m", async (s: GraphStore) => s.addNode({ id: "t", graph: "exploration", kind: "test", title: "t" }));
  const scoped = g.calls.filter((c) => c.path.endsWith("/access_tokens") && c.body?.repositories);
  assert.ok(scoped.length > 0);
  for (const t of scoped) assert.deepEqual(t.body, { repositories: ["tictactoe"], permissions: { contents: "write", pull_requests: "write", checks: "read" } });
  // The fake answers 403 to a token not limited to the repository, so the commit landing proves the write used one.
  assert.ok(g.world.refs[BRANCH]);
  for (const w of writes(g)) assert.match(w.auth, /^Bearer ghs_/, "every write uses an installation token");
});
