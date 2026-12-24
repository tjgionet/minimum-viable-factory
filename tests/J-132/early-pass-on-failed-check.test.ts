// J-132 (ADR-0039 point 3): tests that passed before a job's code reach the owner even when the code fails its checks.
// Why: tictactoe J-33's tests passed on main at 111f1ac before any of its code, but its code failed J-6's check, and the
// gate refused it as check_failed before J-122's check ran: no challenge was opened, and the attempt counted toward the
// job's escalation (https://github.com/tjgionet/minimum-viable-factory/actions/runs/51441572868, tictactoe #161).
//   src/gate/job-writer.ts  merge(): for an implementation whose checks have a failure, the gate asks earlyPass first:
//     detected -> refused with JOB_WRITER_REFUSALS.testsPassBeforeCode (the CLI opens the challenge, closes the pull
//     request, and counts no attempt); pending -> pending; clear -> refused with checkFailed, as before. With every check
//     passed, J-122's order holds: earlyPass is asked after the checks and before the merge, from the one call site.
// The fake GitHub is J-106's job-writer fake. No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createHash } from "node:crypto";
import { JOB_WRITER_REFUSALS, REQUIRED_CHECK, jobWriter } from "../../src/gate/job-writer.ts";
import { applyAndMerge } from "../../src/gate/product-apply.ts";
import { COUNTED_REFUSALS } from "../../src/store/attempts.ts";
import type { JobPatch } from "../../src/build-job/job-patch.ts";
import { BASE, FACTORY, GRAPH, PRD, PRD_PATH, PRODUCT } from "../J-106/fixture.ts";
import { readFileSync } from "node:fs";
import type { EarlyPass } from "../../src/gate/early-pass.ts";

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

const writer = (g: ReturnType<typeof github>, earlyPass?: EarlyPass, asked?: string[]) =>
  jobWriter({
    fetch: g.fetch as any, appId: APP_ID, privateKey: PRIVATE, factoryRepository: FACTORY, now: () => T0,
    ...(earlyPass ? { earlyPass: async (job: string) => { asked?.push(job); return earlyPass; } } : {}),
  });
const writes = (g: ReturnType<typeof github>) => g.calls.filter((c) => c.method !== "GET" && !c.path.endsWith("/access_tokens"));
const merges = (g: ReturnType<typeof github>) => g.calls.filter((c) => c.path.endsWith("/merge"));
const PR = `https://github.com/${PRODUCT}/pull/7`;
const SUCCESS = (name: string) => ({ name, status: "completed", conclusion: "success" });

const FAILED = [{ name: REQUIRED_CHECK, status: "completed", conclusion: "failure" }, SUCCESS("typecheck")];
const DETECTED: EarlyPass = { status: "detected", commit: "e".repeat(40), runLink: "https://github.com/tjgionet/tictactoe/actions/runs/1/job/2", files: ["tests/J-1/scaffold.test.ts"] };

test("a failed check does not hide tests that passed before the code: the refusal is tests passing before code", async () => {
  const g = github({ main: { ...WITH_TESTS }, checks: FAILED as any });
  const asked: string[] = [];
  const w = writer(g, DETECTED, asked);
  await w.apply(CODE);
  const r = await w.merge(PR, CODE);
  assert.equal(r.status, "refused");
  assert.equal((r as any).reason, JOB_WRITER_REFUSALS.testsPassBeforeCode);
  assert.match((r as any).detail, /eeeeeee/);
  assert.deepEqual(asked, ["J-1"]);
  assert.equal(merges(g).length, 0);
  assert.ok(!(COUNTED_REFUSALS as readonly string[]).includes((r as any).reason), "the agent's attempt is not counted");
});

test("a failed check with tests that failed where they were added is refused as check_failed, and counted", async () => {
  const g = github({ main: { ...WITH_TESTS }, checks: FAILED as any });
  const w = writer(g, { status: "clear", detail: "J-1's tests failed where added" });
  await w.apply(CODE);
  const r = await w.merge(PR, CODE);
  assert.equal((r as any).reason, JOB_WRITER_REFUSALS.checkFailed);
  assert.ok((COUNTED_REFUSALS as readonly string[]).includes(JOB_WRITER_REFUSALS.checkFailed));
  assert.equal(merges(g).length, 0);
});

test("a failed check waits while the early-pass read is pending, and merges nothing", async () => {
  const g = github({ main: { ...WITH_TESTS }, checks: FAILED as any });
  const w = writer(g, { status: "pending", detail: "the test check at the tests' commit is running" });
  await w.apply(CODE);
  const r = await w.merge(PR, CODE);
  assert.equal(r.status, "pending");
  assert.equal(merges(g).length, 0);
});

test("without earlyPass a failed check is refused as before; with passing checks J-122's order still holds", async () => {
  const g = github({ main: { ...WITH_TESTS }, checks: FAILED as any });
  const w = writer(g);
  await w.apply(CODE);
  assert.equal(((await w.merge(PR, CODE)) as any).reason, JOB_WRITER_REFUSALS.checkFailed);

  const ok = github({ main: { ...WITH_TESTS }, checks: [SUCCESS(REQUIRED_CHECK), SUCCESS("typecheck")] as any });
  const w2 = writer(ok, DETECTED);
  await w2.apply(CODE);
  assert.equal(((await w2.merge(PR, CODE)) as any).reason, JOB_WRITER_REFUSALS.testsPassBeforeCode);

  const source = readFileSync(new URL("../../src/gate/job-writer.ts", import.meta.url), "utf8");
  assert.equal(source.split("o.earlyPass(").length - 1, 1, "one call site for both paths");
});
