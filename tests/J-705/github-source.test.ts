// J-705: the deployed front reads the product's records from GitHub without a credential (PRD-007; ADR-0021,
// ADR-0022). front holds no GitHub credential, so it reads a public product repository's state/ files from
// raw.githubusercontent.com and its workflow runs from the Actions API, by plain GET with no authorization header.
// No network: fetch is a fake. The last tests load the bundle the stack deploys, as tests/J-702/package.test.ts does.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation:
//   src/console/status.ts
//     githubStatusSource({ fetch, repository, ref? }) -> StatusSource. Throws unless repository is owner/name and ref
//       (default "HEAD") is a plain ref. stateFile(name) GETs
//       https://raw.githubusercontent.com/<repository>/<ref>/state/<name>: 404 is undefined, any other failure rejects,
//       and a name that is not one of the store's state files rejects without a request. actionsRuns() GETs
//       https://api.github.com/repos/<repository>/actions/runs?per_page=20 and maps each workflow run to
//       { id, name, status, conclusion, url: html_url, createdAt: created_at, headSha: head_sha }, keeping only runs
//       whose html_url is on https://github.com/.
//   src/console/lambda-front.ts
//     With STATUS_REPOSITORY and REQUIRED_CHECKS (comma-separated check types) set, and STATUS_REF optional, front's
//     status reads that repository through githubStatusSource and the runtime's fetch. Without them, status is not
//     set up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import * as nodeCrypto from "node:crypto";
import { githubStatusSource, statusFromRecords } from "../../src/console/status.ts";
import { factoryConsole, type ConsoleConfig } from "../../infra/stacks/factory-console.ts";
import { issueSession, COOKIE_NAME } from "../../src/console/session.ts";
import { FileGraphStore } from "../../src/store/file.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { fixtureState, T0, REPO, REQ } from "./fixture.ts";

type Req = { url: string; init: any };

function fakeFetch(answer: (url: string) => { status: number; body: string }) {
  const requests: Req[] = [];
  const fetch = async (url: string, init?: any) => {
    requests.push({ url: String(url), init });
    const a = answer(String(url));
    return new Response(a.body, { status: a.status });
  };
  return { requests, fetch };
}

function noCredential(requests: Req[]) {
  for (const r of requests) {
    const method = String(r.init?.method ?? "GET").toUpperCase();
    assert.equal(method, "GET", r.url);
    const h = new Headers(r.init?.headers ?? {});
    assert.equal(h.get("authorization"), null, `no credential on ${r.url}`);
    assert.equal(h.get("cookie"), null, `no cookie on ${r.url}`);
  }
}

const GH_RUNS = {
  total_count: 3,
  workflow_runs: [
    { id: 101, name: "CI", status: "completed", conclusion: "success", html_url: "https://github.com/acme/widget/actions/runs/101", created_at: "2026-12-18T10:00:00Z", head_sha: "abc1230", extra: "ignored" },
    { id: 102, name: "CI", status: "queued", conclusion: null, html_url: "https://github.com/acme/widget/actions/runs/102", created_at: "2026-12-18T11:00:00Z", head_sha: "def4560" },
    { id: 103, name: "Evil", status: "completed", conclusion: "success", html_url: "javascript:alert(1)", created_at: "2026-12-18T11:00:00Z", head_sha: "x" },
  ],
};

test("state files are read from raw.githubusercontent.com at the ref, without a credential", async () => {
  const f = fakeFetch((url) => (url.endsWith("/nodes.jsonl") ? { status: 200, body: "line\n" } : { status: 404, body: "404: Not Found" }));
  const s = githubStatusSource({ fetch: f.fetch as any, repository: REPO });
  assert.equal(await s.stateFile("nodes.jsonl"), "line\n");
  assert.equal(await s.stateFile("edges.jsonl"), undefined, "a missing file is undefined");
  assert.deepEqual(f.requests.map((r) => r.url), [
    "https://raw.githubusercontent.com/acme/widget/HEAD/state/nodes.jsonl",
    "https://raw.githubusercontent.com/acme/widget/HEAD/state/edges.jsonl",
  ]);
  const g = fakeFetch(() => ({ status: 200, body: "" }));
  await githubStatusSource({ fetch: g.fetch as any, repository: REPO, ref: "factory-state" }).stateFile("runs.jsonl");
  assert.equal(g.requests[0]!.url, "https://raw.githubusercontent.com/acme/widget/factory-state/state/runs.jsonl");
  noCredential([...f.requests, ...g.requests]);
});

test("a failed read rejects, and a name that is not a state file is refused without a request", async () => {
  const f = fakeFetch(() => ({ status: 500, body: "oops" }));
  const s = githubStatusSource({ fetch: f.fetch as any, repository: REPO });
  await assert.rejects(s.stateFile("nodes.jsonl"));
  const n = f.requests.length;
  for (const bad of ["secrets.jsonl", "../nodes.jsonl", "nodes.jsonl?x=1", ""]) await assert.rejects(s.stateFile(bad), bad);
  assert.equal(f.requests.length, n);
});

test("workflow runs come from the Actions API, without a credential, mapped and limited to GitHub links", async () => {
  const f = fakeFetch(() => ({ status: 200, body: JSON.stringify(GH_RUNS) }));
  const runs = await githubStatusSource({ fetch: f.fetch as any, repository: REPO }).actionsRuns();
  assert.deepEqual(f.requests.map((r) => r.url), ["https://api.github.com/repos/acme/widget/actions/runs?per_page=20"]);
  assert.deepEqual(runs, [
    { id: 101, name: "CI", status: "completed", conclusion: "success", url: "https://github.com/acme/widget/actions/runs/101", createdAt: "2026-12-18T10:00:00Z", headSha: "abc1230" },
    { id: 102, name: "CI", status: "queued", conclusion: null, url: "https://github.com/acme/widget/actions/runs/102", createdAt: "2026-12-18T11:00:00Z", headSha: "def4560" },
  ]);
  noCredential(f.requests);
  const down = fakeFetch(() => ({ status: 403, body: "rate limited" }));
  await assert.rejects(githubStatusSource({ fetch: down.fetch as any, repository: REPO }).actionsRuns());
});

test("a repository or ref that is not plain is refused", () => {
  const f = fakeFetch(() => ({ status: 200, body: "" }));
  for (const repository of ["acme", "acme/widget/x", "../x", "acme/wid get", "acme/widget?x", ""]) {
    assert.throws(() => githubStatusSource({ fetch: f.fetch as any, repository }), repository);
  }
  for (const ref of ["a..b", "a b", "", "x?y", "x#y"]) {
    assert.throws(() => githubStatusSource({ fetch: f.fetch as any, repository: REPO, ref }), ref);
  }
});

test("over a fixture state served as GitHub would serve it, job states are the proof query's", async () => {
  const dir = await fixtureState();
  const f = fakeFetch((url) => {
    if (url.startsWith("https://api.github.com/")) return { status: 200, body: JSON.stringify(GH_RUNS) };
    const name = url.split("/state/")[1]!;
    return existsSync(join(dir, name)) ? { status: 200, body: readFileSync(join(dir, name), "utf8") } : { status: 404, body: "" };
  });
  const s = await statusFromRecords(githubStatusSource({ fetch: f.fetch as any, repository: REPO }), { repository: REPO, requiredChecks: REQ, now: T0 });
  const proven = new Set(await provenJobIds(await FileGraphStore.open(dir), REQ, T0));
  assert.equal(s.jobs.length, 6);
  for (const j of s.jobs) assert.equal(j.proven, proven.has(j.id), j.id);
  assert.equal(s.actions.length, 2);
  noCredential(f.requests);
});

// The deployed bundle, loaded as Lambda loads it, with a fake runtime and SDK (see tests/J-702/package.test.ts).
const MODEL = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
const BASE: ConsoleConfig = { region: "us-east-1", accountId: "123456789012", modelIds: [MODEL], frontReservedConcurrency: 2 };
const FRONT = { ownerId: 14298783, clientId: "Iv1.fixtureclient", repository: "tjgionet/minimum-viable-factory", chatModelId: MODEL };
const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const ENV = {
  DRAFTS_TABLE: "drafts-table", SIGNING_KEY_ARN: "arn:signing", CLIENT_SECRET_ARN: "arn:client", OWNER_ID: "14298783",
  GITHUB_CLIENT_ID: "Iv1.fixtureclient", REPOSITORY: "tjgionet/minimum-viable-factory", MODEL_ID: MODEL,
};

function loadDeployed(env: Record<string, string>, serve: (url: string) => { status: number; body: string }) {
  const source = factoryConsole({ ...BASE, front: FRONT }).Resources.FrontFunction!.Properties.Code.ZipFile as string;
  const command = (name: string) => ({ [name]: class { input: any; constructor(input: any) { this.input = input; } } })[name]!;
  const client = (answer: (c: string, input: any) => any) => class { constructor(_: unknown) {} async send(cmd: any) { return answer(cmd.constructor.name, cmd.input); } };
  const modules: Record<string, any> = {
    "@aws-sdk/client-secrets-manager": {
      SecretsManagerClient: client((_c, input) => ({ SecretString: input.SecretId === "arn:signing" ? KEY : "fixture-client-secret-0123456789" })),
      GetSecretValueCommand: command("GetSecretValueCommand"),
    },
    "@aws-sdk/client-dynamodb": {
      DynamoDBClient: client(() => { throw new Error("status does not use DynamoDB"); }),
      GetItemCommand: command("GetItemCommand"), PutItemCommand: command("PutItemCommand"), UpdateItemCommand: command("UpdateItemCommand"),
    },
    "@aws-sdk/client-bedrock-runtime": {
      BedrockRuntimeClient: client(() => { throw new Error("status does not call a model"); }),
      ConverseStreamCommand: command("ConverseStreamCommand"),
    },
  };
  const requests: Req[] = [];
  const lines: string[] = [];
  const module = { exports: {} as any };
  const awslambda = { streamifyResponse: (fn: any) => fn, HttpResponseStream: { from(s: any, prelude: any) { s.prelude = prelude; return s; } } };
  const context = vm.createContext({
    module, exports: module.exports, awslambda, process: { env },
    require: (name: string) => {
      if (name in modules) return modules[name];
      if (name === "node:crypto") return nodeCrypto;
      throw new Error(`front may not load ${name}`);
    },
    console: { log: (l: string) => void lines.push(String(l)), error: (l: string) => void lines.push(String(l)) },
    Buffer, URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout, structuredClone,
    fetch: async (url: string, init: any = {}) => {
      requests.push({ url: String(url), init });
      const a = serve(String(url));
      return { ok: a.status >= 200 && a.status < 300, status: a.status, text: async () => a.body, json: async () => JSON.parse(a.body) };
    },
  });
  vm.runInContext(source, context, { filename: "index.js" });
  const get = async (path: string) => {
    const s: any = { chunks: [] as string[], ended: false };
    s.write = (c: any) => void s.chunks.push(String(c));
    s.end = () => void (s.ended = true);
    const cookie = `${COOKIE_NAME}=${issueSession(KEY, 14298783, new Date())}`;
    await module.exports.handler({ version: "2.0", rawPath: path, rawQueryString: "", cookies: [cookie], headers: {}, isBase64Encoded: false, requestContext: { http: { method: "GET", path } } }, s, {});
    return { status: s.prelude.statusCode as number, body: s.chunks.join("") as string };
  };
  return { get, requests, lines };
}

test("the deployed front, given a product repository, reads its records from GitHub without a credential", async () => {
  const dir = await fixtureState();
  const f = loadDeployed({ ...ENV, STATUS_REPOSITORY: REPO, REQUIRED_CHECKS: "unit", STATUS_REF: "factory-state" }, (url) => {
    if (url.startsWith("https://api.github.com/repos/acme/widget/actions/runs")) return { status: 200, body: JSON.stringify(GH_RUNS) };
    const prefix = "https://raw.githubusercontent.com/acme/widget/factory-state/state/";
    if (!url.startsWith(prefix)) return { status: 599, body: "unexpected" };
    const name = url.slice(prefix.length);
    return existsSync(join(dir, name)) ? { status: 200, body: readFileSync(join(dir, name), "utf8") } : { status: 404, body: "" };
  });
  const r = await f.get("/status");
  assert.equal(r.status, 200, r.body);
  const s = JSON.parse(r.body);
  const proven = new Set(await provenJobIds(await FileGraphStore.open(dir), REQ, T0));
  assert.deepEqual(s.jobs.map((j: any) => [j.id, j.proven]), ["J-1", "J-2", "J-3", "J-4", "J-5", "J-6"].map((id) => [id, proven.has(id)]));
  assert.deepEqual(s.requiredChecks, ["unit"]);
  assert.ok(f.requests.length > 0);
  for (const r of f.requests) assert.ok(r.url.startsWith("https://raw.githubusercontent.com/acme/widget/factory-state/state/") || r.url.startsWith("https://api.github.com/repos/acme/widget/"), r.url);
  noCredential(f.requests);
  const page = await f.get("/");
  assert.equal(page.status, 200);
  assert.match(page.body, /data-job="J-1"[^>]*data-state="proven"/);
});

test("the deployed front without a product repository configured has no status, and makes no request", async () => {
  const f = loadDeployed(ENV, () => ({ status: 599, body: "" }));
  const r = await f.get("/status");
  assert.equal(r.status, 503);
  assert.equal(JSON.parse(r.body).reason, "status_not_set_up");
  assert.equal((await f.get("/")).status, 200);
  assert.deepEqual(f.requests, []);
});
