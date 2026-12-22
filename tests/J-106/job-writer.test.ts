// J-106 slice: the gate writes one job's tests, then its code, into the product repository through the gate GitHub
// App, and merges them (ADR-0022 point 6, ADR-0023 point 5, ADR-0004, ADR-0005, AGENTS.md Bootstrapping).
//   - It trusts nothing the agent job hands it. Before it writes, and again before it merges, it reads the product's
//     main itself: main must still be the commit the patch was built on; the job must be in graph.md and the top of the
//     frontier; every path must be one the stage may change under the anchors graph.md gives the job (never the
//     patch's word); a tests patch never replaces tests already on main; code comes only once the job's tests are there.
//   - The app must be installed only on chosen product repositories, never on all and never on this factory.
//     Every write uses a token limited to the one product repository.
//   - It merges only its own pull request, open, on main, from its branch, holding exactly the patch at the head
//     commit it checked. It never reads a pull request's title or body.
//   - A tests pull request merges without waiting for the checks, which fail until the job's code exists.
//   - An implementation pull request merges only when every check has passed and one of them is named `test`. No
//     checks at all, or passing checks without `test` or without `typecheck` (ADR-0027), leave it waiting; a failed
//     check refuses it.
// The test makes a throwaway RSA key at run time, so no file holds anything shaped like a key. No network calls.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/gate/job-writer.ts. It exports:
//   JOB_WRITER_REFUSALS, REQUIRED_CHECK ("test")
//   jobWriter({ fetch, appId, privateKey, factoryRepository, now }) -> {
//     apply(patch: JobPatch): Promise<string>                       the pull request's address; throws when refused
//     merge(prUrl, patch): Promise<{ status: "merged", sha } | { status: "pending", detail } | { status: "refused", reason, detail }>
//   }
// and src/gate/product-apply.ts applyAndMerge works with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createHash } from "node:crypto";
import { JOB_WRITER_REFUSALS, REQUIRED_CHECK, jobWriter } from "../../src/gate/job-writer.ts";
import { applyAndMerge } from "../../src/gate/product-apply.ts";
import type { JobPatch } from "../../src/build-job/job-patch.ts";
import { BASE, FACTORY, GRAPH, PRD, PRD_PATH, PRODUCT } from "./fixture.ts";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PRIVATE = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const SLUG = "factory-gate-tjgionet";
const APP_ID = 6299091;
const T0 = new Date("2026-12-19T12:00:00Z");
const API = "https://api.github.com";
const HEAD = "c".repeat(40);
const blobSha = (s: string) => `blob-${createHash("sha256").update(s).digest("hex").slice(0, 8)}`;
const TESTS: JobPatch = {
  repository: PRODUCT, job: "J-1", stage: "tests", baseSha: BASE, title: "J-1: tests",
  files: [{ path: "tests/J-1/scaffold.test.ts", content: "// tests\n" }],
};
const CODE: JobPatch = {
  repository: PRODUCT, job: "J-1", stage: "implementation", baseSha: BASE, title: "J-1: implementation",
  files: [{ path: "src/main.ts", content: "export const ready = true;\n" }, { path: "index.html", content: "<!doctype html>\n" }],
};
const ON_MAIN = { "graph.md": GRAPH, [PRD_PATH]: PRD, "index.html": "old\n" };
const WITH_TESTS = { ...ON_MAIN, "tests/J-1/scaffold.test.ts": "// tests\n" };

type Call = { method: string; path: string; query: string; auth: string; body: any };
interface World {
  installations: { id: number; selection: "selected" | "all"; repositories: string[] }[];
  mainSha: string;
  main: Record<string, string>;
  branches: Record<string, Record<string, string>>;
  pr?: { state: string; base: string; head: string; headRepo: string; user: string; files?: { filename: string; status: string }[] };
  headContent?: Record<string, string>;
  checks: { name: string; status: string; conclusion: string | null }[];
}

function github(w: Partial<World> = {}) {
  const world: World = {
    installations: [{ id: 41, selection: "selected", repositories: [PRODUCT] }],
    mainSha: BASE, main: { ...ON_MAIN }, branches: {}, checks: [], ...w,
  };
  const calls: Call[] = [];
  const tokens = new Map<string, { installation: number; repositories?: string[]; permissions?: unknown }>();
  const fetch = async (url: string, init: any = {}) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = String(v);
    const u = new URL(String(url));
    const call: Call = { method: (init.method ?? "GET").toUpperCase(), path: u.pathname, query: u.search, auth: headers.authorization ?? "", body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    assert.equal(u.origin, API, "only GitHub's API is called");
    const bearer = call.auth.replace(/^Bearer /, "");
    const isJwt = bearer.split(".").length === 3;
    const tok = tokens.get(bearer);

    if (call.method === "GET" && call.path === "/app") return isJwt ? json(200, { id: APP_ID, slug: SLUG }) : json(401, {});
    if (call.method === "GET" && call.path === "/app/installations") {
      return isJwt ? json(200, world.installations.map((i) => ({ id: i.id, repository_selection: i.selection }))) : json(401, {});
    }
    const inst = /^\/repos\/([^/]+\/[^/]+)\/installation$/.exec(call.path);
    if (call.method === "GET" && inst) {
      if (!isJwt) return json(401, {});
      const i = world.installations.find((x) => x.selection === "all" || x.repositories.includes(inst[1]!));
      return i ? json(200, { id: i.id }) : json(404, {});
    }
    const at = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(call.path);
    if (call.method === "POST" && at) {
      if (!isJwt) return json(401, {});
      const t = `ghs_fixture${tokens.size}`;
      tokens.set(t, { installation: Number(at[1]), repositories: call.body?.repositories, permissions: call.body?.permissions });
      return json(201, { token: t });
    }
    if (!tok) return json(401, { message: "Bad credentials" });
    if (call.method === "GET" && call.path === "/installation/repositories") {
      const i = world.installations.find((x) => x.id === tok.installation)!;
      return json(200, { repositories: i.repositories.map((full_name) => ({ full_name })) });
    }
    const repo = /^\/repos\/([^/]+\/[^/]+)/.exec(call.path)?.[1];
    if (repo === undefined) return json(404, {});
    if (!tok.repositories || tok.repositories.length !== 1 || tok.repositories[0] !== repo.split("/")[1]) return json(403, { message: "token not limited to this repository" });
    if (repo !== PRODUCT) return json(404, {});
    const rest = call.path.slice(`/repos/${PRODUCT}`.length);
    if (call.method === "GET" && rest === "/git/ref/heads/main") return json(200, { object: { sha: world.mainSha } });
    if (call.method === "POST" && rest === "/git/refs") {
      const b = String(call.body.ref).replace(/^refs\/heads\//, "");
      if (world.branches[b]) return json(422, { message: "Reference already exists" });
      if (call.body.sha !== world.mainSha) return json(422, { message: "unexpected base" });
      world.branches[b] = { ...world.main };
      return json(201, {});
    }
    const contents = /^\/contents\/(.+)$/.exec(rest);
    if (contents) {
      const path = contents[1]!.split("/").map(decodeURIComponent).join("/");
      const ref = new URLSearchParams(u.search).get("ref") ?? "main";
      if (call.method === "GET") {
        const files = ref === "main" || ref === world.mainSha ? world.main : ref === HEAD ? (world.headContent ?? {}) : world.branches[ref];
        const c = files?.[path];
        if (c === undefined) {
          const inside = Object.keys(files ?? {}).filter((k) => k.startsWith(`${path}/`));
          return inside.length > 0 ? json(200, inside.map((k) => ({ path: k, type: "file" }))) : json(404, {});
        }
        return json(200, { path, sha: blobSha(c), encoding: "base64", content: Buffer.from(c).toString("base64") });
      }
      if (call.method === "PUT") {
        const files = world.branches[call.body.branch];
        if (!files) return json(404, {});
        if (files[path] !== undefined && call.body.sha !== blobSha(files[path]!)) return json(409, { message: "sha mismatch" });
        if (files[path] === undefined && call.body.sha !== undefined) return json(422, {});
        files[path] = Buffer.from(call.body.content, "base64").toString("utf8");
        return json(200, {});
      }
    }
    if (call.method === "POST" && rest === "/pulls") {
      world.pr = { state: "open", base: call.body.base, head: call.body.head, headRepo: PRODUCT, user: `${SLUG}[bot]` };
      world.headContent = { ...world.branches[call.body.head] };
      return json(201, { number: 7, html_url: `https://github.com/${PRODUCT}/pull/7` });
    }
    if (call.method === "GET" && rest === "/pulls/7" && world.pr) {
      const p = world.pr;
      const answer = { number: 7, state: p.state, user: { login: p.user }, base: { ref: p.base, repo: { full_name: PRODUCT } }, head: { ref: p.head, sha: HEAD, repo: { full_name: p.headRepo } } };
      for (const field of ["body", "title"]) {
        Object.defineProperty(answer, field, { enumerable: false, get() { throw new Error(`the gate read the pull request's ${field}`); } });
      }
      return { ok: true, status: 200, json: async () => answer } as unknown as Response;
    }
    if (call.method === "GET" && rest === "/pulls/7/files" && world.pr) {
      const files = world.pr.files ?? Object.keys(world.headContent ?? {}).filter((k) => world.headContent![k] !== world.main[k])
        .map((filename) => ({ filename, status: world.main[filename] === undefined ? "added" : "modified" }));
      return json(200, files);
    }
    if (call.method === "GET" && rest === `/commits/${HEAD}/check-runs`) return json(200, { total_count: world.checks.length, check_runs: world.checks });
    if (call.method === "PUT" && rest === "/pulls/7/merge") {
      if (call.body?.sha !== HEAD) return json(409, { message: "head moved" });
      return json(200, { merged: true, sha: "d".repeat(40) });
    }
    return json(404, {});
  };
  return { calls, fetch, world };
}

const writer = (g: ReturnType<typeof github>, factoryRepository = FACTORY) =>
  jobWriter({ fetch: g.fetch as any, appId: APP_ID, privateKey: PRIVATE, factoryRepository, now: () => T0 });
const writes = (g: ReturnType<typeof github>) => g.calls.filter((c) => c.method !== "GET" && !c.path.endsWith("/access_tokens"));
const merges = (g: ReturnType<typeof github>) => g.calls.filter((c) => c.path.endsWith("/merge"));
const PR = `https://github.com/${PRODUCT}/pull/7`;
const SUCCESS = (name: string) => ({ name, status: "completed", conclusion: "success" });

test("a tests patch becomes one pull request from main's commit, and merges without waiting for checks", async () => {
  const g = github({ checks: [{ name: REQUIRED_CHECK, status: "completed", conclusion: "failure" }] });
  const w = writer(g);
  assert.equal(await w.apply(TESTS), PR);
  const branch = Object.keys(g.world.branches)[0]!;
  assert.match(branch, /^factory\/j-1\/tests-[0-9a-f]{12}$/);
  assert.equal(g.world.branches[branch]!["tests/J-1/scaffold.test.ts"], "// tests\n");
  const pr = g.calls.find((c) => c.method === "POST" && c.path.endsWith("/pulls"))!;
  assert.deepEqual([pr.body.head, pr.body.base, pr.body.title], [branch, "main", "J-1: tests"]);

  const r = await w.merge(PR, TESTS);
  assert.deepEqual(r, { status: "merged", sha: "d".repeat(40) });
  assert.equal(merges(g).length, 1);
  assert.deepEqual(merges(g)[0]!.body, { sha: HEAD, merge_method: "merge" });
});

test("every write uses a token limited to the one product repository and to contents, pull requests and checks", async () => {
  const g = github({ main: { ...WITH_TESTS }, checks: [SUCCESS(REQUIRED_CHECK), SUCCESS("typecheck")] });
  const w = writer(g);
  await w.apply(CODE);
  await w.merge(PR, CODE);
  const scoped = g.calls.filter((c) => c.path.endsWith("/access_tokens") && c.body?.repositories);
  assert.ok(scoped.length > 0);
  for (const t of scoped) assert.deepEqual(t.body, { repositories: ["tictactoe"], permissions: { contents: "write", pull_requests: "write", checks: "read" } });
});

test("an implementation patch merges only once every check has passed, among them test and typecheck", async () => {
  for (const [checks, expected] of [
    [[], "pending"],
    [[SUCCESS("lint")], "pending"],
    [[SUCCESS("Test")], "pending"],
    [[{ name: REQUIRED_CHECK, status: "completed", conclusion: "skipped" }], "pending"],
    [[SUCCESS(REQUIRED_CHECK), { name: "lint", status: "in_progress", conclusion: null }], "pending"],
    [[{ name: REQUIRED_CHECK, status: "queued", conclusion: null }], "pending"],
    [[{ name: REQUIRED_CHECK, status: "completed", conclusion: "failure" }], "refused"],
    [[SUCCESS(REQUIRED_CHECK), { name: "lint", status: "completed", conclusion: "cancelled" }], "refused"],
    [[SUCCESS(REQUIRED_CHECK), { name: "lint", status: "completed", conclusion: "timed_out" }], "refused"],
    // The type check is required too (ADR-0027, J-108): `test` alone, or with a failed or skipped typecheck, does not merge.
    [[SUCCESS(REQUIRED_CHECK)], "pending"],
    [[SUCCESS(REQUIRED_CHECK), { name: "typecheck", status: "completed", conclusion: "skipped" }], "pending"],
    [[SUCCESS(REQUIRED_CHECK), { name: "typecheck", status: "completed", conclusion: "failure" }], "refused"],
    [[SUCCESS("typecheck")], "pending"],
    [[SUCCESS(REQUIRED_CHECK), SUCCESS("typecheck")], "merged"],
    [[SUCCESS(REQUIRED_CHECK), SUCCESS("typecheck"), { name: "lint", status: "completed", conclusion: "neutral" }], "merged"],
  ] as const) {
    const g = github({ main: { ...WITH_TESTS }, checks: checks as any });
    const w = writer(g);
    await w.apply(CODE);
    const r = await w.merge(PR, CODE);
    assert.equal(r.status, expected, JSON.stringify(checks));
    if (expected === "refused") assert.equal((r as any).reason, JOB_WRITER_REFUSALS.checkFailed);
    assert.equal(merges(g).length, expected === "merged" ? 1 : 0, JSON.stringify(checks));
  }
});

test("the existing file an implementation replaces is written over its own blob", async () => {
  const g = github({ main: { ...WITH_TESTS } });
  await writer(g).apply(CODE);
  const put = g.calls.find((c) => c.method === "PUT" && c.path.endsWith("/contents/index.html"))!;
  assert.equal(put.body.sha, blobSha("old\n"));
  const added = g.calls.find((c) => c.method === "PUT" && c.path.endsWith("/contents/src/main.ts"))!;
  assert.equal(added.body.sha, undefined);
});

test("the gate reads the job's anchors from the product's graph itself, and refuses paths outside them, before any write", async () => {
  const narrow = GRAPH.replace("| J-1 | Scaffold project structure | | `index.html`, `src/` | open |", "| J-1 | Scaffold project structure | | `index.html` | open |");
  for (const [main, patch] of [
    [{ ...WITH_TESTS, "graph.md": narrow }, CODE],
    [WITH_TESTS, { ...CODE, files: [{ path: "tests/J-1/scaffold.test.ts", content: "// weaker\n" }] }],
    [WITH_TESTS, { ...CODE, files: [{ path: ".github/workflows/ci.yml", content: "x" }] }],
    [WITH_TESTS, { ...CODE, files: [{ path: "package.json", content: "{}" }] }],
    [WITH_TESTS, { ...CODE, files: [{ path: "graph.md", content: "x" }] }],
    [ON_MAIN, { ...TESTS, files: [{ path: "src/main.ts", content: "x" }] }],
    [ON_MAIN, { ...TESTS, files: [{ path: "tests/J-2/a.test.ts", content: "x" }] }],
  ] as [Record<string, string>, JobPatch][]) {
    const g = github({ main: { ...main } });
    await assert.rejects(writer(g).apply(patch), new RegExp(JOB_WRITER_REFUSALS.badPatch), JSON.stringify(patch.files.map((f) => f.path)));
    assert.equal(writes(g).length, 0);
  }
});

test("main moved, a job not on top of the frontier or not in the graph, locked tests, or no tests yet: refused before any write", async () => {
  const cases: [Partial<World>, JobPatch, string][] = [
    [{ mainSha: "b".repeat(40) }, TESTS, JOB_WRITER_REFUSALS.mainMoved],
    [{}, { ...TESTS, job: "J-3", files: [{ path: "tests/J-3/a.test.ts", content: "x" }] }, JOB_WRITER_REFUSALS.notOnFrontier],
    [{}, { ...TESTS, job: "J-9", files: [{ path: "tests/J-9/a.test.ts", content: "x" }] }, JOB_WRITER_REFUSALS.unknownJob],
    [{ main: { ...WITH_TESTS } }, TESTS, JOB_WRITER_REFUSALS.testsLocked],
    [{ main: { ...WITH_TESTS } }, { ...TESTS, files: [{ path: "tests/J-1/more.test.ts", content: "x" }] }, JOB_WRITER_REFUSALS.testsLocked],
    [{}, CODE, JOB_WRITER_REFUSALS.noTests],
    [{ main: { ...ON_MAIN, "graph.md": GRAPH.replace("| Job | Title |", "| Jobs | Title |") } }, TESTS, JOB_WRITER_REFUSALS.badProductGraph],
    [{ main: { "graph.md": GRAPH } }, TESTS, JOB_WRITER_REFUSALS.badProductGraph],
    [{}, { ...TESTS, repository: FACTORY }, JOB_WRITER_REFUSALS.badPatch],
    [{}, { ...TESTS, repository: "tjgionet/other" }, JOB_WRITER_REFUSALS.badPatch],
    [{ installations: [{ id: 41, selection: "all", repositories: [PRODUCT] }] }, TESTS, JOB_WRITER_REFUSALS.allRepositories],
    [{ installations: [{ id: 41, selection: "selected", repositories: [PRODUCT, FACTORY] }] }, TESTS, JOB_WRITER_REFUSALS.installedOnFactory],
  ];
  for (const [w, patch, reason] of cases) {
    const g = github(w);
    await assert.rejects(writer(g).apply(patch), (e: Error) => e.message.startsWith(`${reason}:`), `${reason}`);
    assert.equal(writes(g).length, 0, reason);
  }
});

test("the gate merges only its own unchanged pull request, and checks the product's main again first", async () => {
  const cases: [string, (g: ReturnType<typeof github>) => void, string][] = [
    ["closed", (g) => { g.world.pr!.state = "closed"; }, JOB_WRITER_REFUSALS.notTheGatePr],
    ["someone else's", (g) => { g.world.pr!.user = "mallory"; }, JOB_WRITER_REFUSALS.notTheGatePr],
    ["another base", (g) => { g.world.pr!.base = "dev"; }, JOB_WRITER_REFUSALS.notTheGatePr],
    ["another branch", (g) => { g.world.pr!.head = "factory/j-1/code-000000000000"; }, JOB_WRITER_REFUSALS.notTheGatePr],
    ["from a fork", (g) => { g.world.pr!.headRepo = "mallory/tictactoe"; }, JOB_WRITER_REFUSALS.notTheGatePr],
    ["changed content", (g) => { g.world.headContent!["src/main.ts"] = "export const ready = 1;\n"; }, JOB_WRITER_REFUSALS.notTheGatePr],
    ["an extra file", (g) => { g.world.headContent!["tests/J-1/scaffold.test.ts"] = "// weakened\n"; }, JOB_WRITER_REFUSALS.notTheGatePr],
    ["a removed file", (g) => { g.world.pr!.files = [{ filename: "src/main.ts", status: "added" }, { filename: "index.html", status: "removed" }]; }, JOB_WRITER_REFUSALS.notTheGatePr],
    ["a renamed file", (g) => { g.world.pr!.files = [{ filename: "src/main.ts", status: "renamed" }, { filename: "index.html", status: "modified" }]; }, JOB_WRITER_REFUSALS.notTheGatePr],
    ["main moved", (g) => { g.world.mainSha = "b".repeat(40); }, JOB_WRITER_REFUSALS.mainMoved],
    ["tests removed from main", (g) => { delete g.world.main["tests/J-1/scaffold.test.ts"]; }, JOB_WRITER_REFUSALS.noTests],
  ];
  for (const [name, change, reason] of cases) {
    const g = github({ main: { ...WITH_TESTS }, checks: [SUCCESS(REQUIRED_CHECK), SUCCESS("typecheck")] });
    const w = writer(g);
    await w.apply(CODE);
    change(g);
    const r = await w.merge(PR, CODE);
    assert.equal(r.status, "refused", name);
    assert.equal((r as any).reason, reason, `${name}: ${(r as any).detail}`);
    assert.equal(merges(g).length, 0, name);
  }
  const g = github({ main: { ...WITH_TESTS } });
  const r = await writer(g).merge(`https://github.com/tjgionet/other/pull/7`, CODE);
  assert.equal((r as any).reason, JOB_WRITER_REFUSALS.notTheGatePr);
});

test("a tests pull request is checked again before it merges: tests that reached main meanwhile are never replaced", async () => {
  const g = github();
  const w = writer(g);
  await w.apply(TESTS);
  g.world.main["tests/J-1/other.test.ts"] = "// merged by someone else\n";
  const r = await w.merge(PR, TESTS);
  assert.equal(r.status, "refused");
  assert.equal((r as any).reason, JOB_WRITER_REFUSALS.testsLocked);
  assert.equal(merges(g).length, 0);
});

test("applyAndMerge drives the job writer: tests merge at once; code waits for its checks", async () => {
  const g = github();
  const t = await applyAndMerge({ writer: writer(g), patch: TESTS, attempts: 3, pollMs: 1, sleep: async () => {} });
  assert.equal(t.status, "merged");

  const g2 = github({ main: { ...WITH_TESTS }, checks: [{ name: REQUIRED_CHECK, status: "in_progress", conclusion: null }] });
  let sleeps = 0;
  const c = await applyAndMerge({
    writer: writer(g2), patch: CODE, attempts: 3, pollMs: 1,
    sleep: async () => { sleeps++; if (sleeps === 2) g2.world.checks = [SUCCESS(REQUIRED_CHECK), SUCCESS("typecheck")]; },
  });
  assert.equal(c.status, "merged");
  assert.equal(sleeps, 2);
});

test("a file the patch sends unchanged is not in the pull request's list, and the gate still merges", async () => {
  // The model may send a file exactly as main has it. GitHub lists only changed files, so the gate expects only those,
  // and still reads every patch file at the head commit.
  const SAME: JobPatch = { ...CODE, files: [...CODE.files, { path: "index.html", content: "old\n" }].filter((f, i, all) => all.findLastIndex((g) => g.path === f.path) === i) };
  const g = github({ main: { ...WITH_TESTS }, checks: [SUCCESS(REQUIRED_CHECK), SUCCESS("typecheck")] });
  const w = writer(g);
  await w.apply(SAME);
  assert.deepEqual(g.world.pr!.files ?? Object.keys(g.world.headContent!).filter((k) => g.world.headContent![k] !== g.world.main[k]), ["src/main.ts"]);
  const r = await w.merge(PR, SAME);
  assert.equal(r.status, "merged", (r as any).detail);
  assert.equal(merges(g).length, 1);

  const h = github({ main: { ...WITH_TESTS }, checks: [SUCCESS(REQUIRED_CHECK), SUCCESS("typecheck")] });
  const v = writer(h);
  await v.apply(SAME);
  h.world.headContent!["index.html"] = "changed after all\n";
  const s = await v.merge(PR, SAME);
  assert.equal(s.status, "refused");
  assert.equal((s as any).reason, JOB_WRITER_REFUSALS.notTheGatePr);
  assert.equal(merges(h).length, 0);
});
