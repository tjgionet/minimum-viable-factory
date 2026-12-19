// J-706: the deployed front reads what a result needs from GitHub without a credential (PRD-007; ADR-0021,
// ADR-0022). The product's graph.md and prd/ files and the factory's outcome files come from
// raw.githubusercontent.com at main (outcomes are read only from main, J-101); merged pull requests and releases come
// from the GitHub API. Every request is a plain GET with no authorization header. No network: fetch is a fake. The
// last test loads the bundle the stack deploys, as tests/J-705/github-source.test.ts does.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation:
//   src/console/result.ts
//     githubResultSource({ fetch, repository, factoryRepository }) -> ResultSource. Throws unless both are owner/name.
//       productFile(path): path is "graph.md" or "prd/<name>.md" (<name> of letters, digits, ".", "_", "-", not "..");
//         GETs https://raw.githubusercontent.com/<repository>/main/<path>.
//       outcomeFile(path): path is "outcomes/<name>.md"; GETs https://raw.githubusercontent.com/<factoryRepository>/main/<path>.
//         For both, 404 is undefined, any other failure rejects, and any other path rejects without a request.
//       mergedPulls(): GETs https://api.github.com/repos/<repository>/pulls?state=closed&per_page=100 and maps each pull
//         with a merged_at to { number, title, url: html_url, headSha: head.sha, mergeCommitSha: merge_commit_sha,
//         mergedAt: merged_at }, keeping only those whose html_url is on https://github.com/.
//       releases(): GETs https://api.github.com/repos/<repository>/releases?per_page=30 and maps each release that is
//         not a draft or prerelease and has a published_at to { tag: tag_name, name: name or tag_name, url: html_url,
//         publishedAt: published_at }, keeping only those whose html_url is on https://github.com/.
//         For both, a failed answer rejects.
//   src/console/lambda-front.ts
//     When the status is set up (STATUS_REPOSITORY, REQUIRED_CHECKS), the results are too, through githubResultSource
//     over STATUS_REPOSITORY and the factory's REPOSITORY, with the runtime's fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import * as nodeCrypto from "node:crypto";
import { githubResultSource } from "../../src/console/result.ts";
import { factoryConsole, type ConsoleConfig } from "../../infra/stacks/factory-console.ts";
import { issueSession, COOKIE_NAME } from "../../src/console/session.ts";
import { fixtureState, REPO, FACTORY, GRAPH_MD, PRD_FILES, OUTCOME_FILES, C1, C2, C3, PR, RELEASE, PREVIEW_ESCAPED, at } from "./fixture.ts";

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

const source = (fetch: any) => githubResultSource({ fetch, repository: REPO, factoryRepository: FACTORY });

const GH_PULLS = [
  { number: 13, title: "Keep score", html_url: PR(13), head: { sha: C3 }, merge_commit_sha: "6".repeat(40), merged_at: at(2.5).toISOString(), state: "closed" },
  { number: 16, title: "Closed, not merged", html_url: PR(16), head: { sha: "e".repeat(40) }, merge_commit_sha: null, merged_at: null, state: "closed" },
  { number: 17, title: "Evil", html_url: "javascript:alert(1)", head: { sha: "f".repeat(40) }, merge_commit_sha: "f".repeat(40), merged_at: at(2).toISOString() },
  { number: 12, title: "Show the board", html_url: PR(12), head: { sha: "5".repeat(40) }, merge_commit_sha: C2, merged_at: at(3.5).toISOString() },
  { number: 11, title: "Start a game", html_url: PR(11), head: { sha: C1 }, merge_commit_sha: "4".repeat(40), merged_at: at(4.5).toISOString() },
];

const GH_RELEASES = [
  { tag_name: "v1.2.0-rc1", name: "rc", html_url: RELEASE("v1.2.0-rc1"), draft: false, prerelease: true, published_at: at(0.5).toISOString() },
  { tag_name: "v1.1.0", name: "", html_url: RELEASE("v1.1.0"), draft: false, prerelease: false, published_at: at(1).toISOString() },
  { tag_name: "v-draft", name: "draft", html_url: RELEASE("v-draft"), draft: true, prerelease: false, published_at: null },
  { tag_name: "v1.0.0", name: "First release", html_url: RELEASE("v1.0.0"), draft: false, prerelease: false, published_at: at(3).toISOString() },
  { tag_name: "v-evil", name: "evil", html_url: "https://evil.example.com/r", draft: false, prerelease: false, published_at: at(3).toISOString() },
];

test("product files come from the product repository's main, outcome files from the factory's, without a credential", async () => {
  const f = fakeFetch((url) => (url.endsWith("/graph.md") || url.endsWith("/outcomes/play.md") ? { status: 200, body: "text\n" } : { status: 404, body: "404: Not Found" }));
  const s = source(f.fetch);
  assert.equal(await s.productFile("graph.md"), "text\n");
  assert.equal(await s.productFile("prd/PRD-001-play.md"), undefined, "a missing file is undefined");
  assert.equal(await s.outcomeFile("outcomes/play.md"), "text\n");
  assert.equal(await s.outcomeFile("outcomes/gone.md"), undefined);
  assert.deepEqual(f.requests.map((r) => r.url), [
    "https://raw.githubusercontent.com/acme/widget/main/graph.md",
    "https://raw.githubusercontent.com/acme/widget/main/prd/PRD-001-play.md",
    "https://raw.githubusercontent.com/tjgionet/minimum-viable-factory/main/outcomes/play.md",
    "https://raw.githubusercontent.com/tjgionet/minimum-viable-factory/main/outcomes/gone.md",
  ]);
  noCredential(f.requests);
});

test("a failed read rejects, and a path that is not allowed is refused without a request", async () => {
  const f = fakeFetch(() => ({ status: 500, body: "oops" }));
  const s = source(f.fetch);
  await assert.rejects(s.productFile("graph.md"));
  await assert.rejects(s.outcomeFile("outcomes/play.md"));
  const n = f.requests.length;
  for (const bad of ["state/nodes.jsonl", "prd/../graph.md", "prd/a/b.md", "prd/..md", "prd/x.txt", "outcomes/play.md", "../graph.md", "graph.md?x=1", "prd/x.md#y", ""]) {
    await assert.rejects(s.productFile(bad), `product ${bad}`);
  }
  for (const bad of ["graph.md", "outcomes/../graph.md", "outcomes/a/b.md", "outcomes/..md", "outcomes/x.txt", "prd/PRD-001-play.md", "outcomes/x.md?y", ""]) {
    await assert.rejects(s.outcomeFile(bad), `outcome ${bad}`);
  }
  assert.equal(f.requests.length, n);
});

test("merged pull requests come from the API, mapped, merged only, and limited to GitHub links", async () => {
  const f = fakeFetch(() => ({ status: 200, body: JSON.stringify(GH_PULLS) }));
  const pulls = await source(f.fetch).mergedPulls();
  assert.deepEqual(f.requests.map((r) => r.url), ["https://api.github.com/repos/acme/widget/pulls?state=closed&per_page=100"]);
  assert.deepEqual(pulls, [
    { number: 13, title: "Keep score", url: PR(13), headSha: C3, mergeCommitSha: "6".repeat(40), mergedAt: at(2.5).toISOString() },
    { number: 12, title: "Show the board", url: PR(12), headSha: "5".repeat(40), mergeCommitSha: C2, mergedAt: at(3.5).toISOString() },
    { number: 11, title: "Start a game", url: PR(11), headSha: C1, mergeCommitSha: "4".repeat(40), mergedAt: at(4.5).toISOString() },
  ]);
  noCredential(f.requests);
  const down = fakeFetch(() => ({ status: 403, body: "rate limited" }));
  await assert.rejects(source(down.fetch).mergedPulls());
});

test("releases come from the API, published only, and limited to GitHub links", async () => {
  const f = fakeFetch(() => ({ status: 200, body: JSON.stringify(GH_RELEASES) }));
  const releases = await source(f.fetch).releases();
  assert.deepEqual(f.requests.map((r) => r.url), ["https://api.github.com/repos/acme/widget/releases?per_page=30"]);
  assert.deepEqual(releases, [
    { tag: "v1.1.0", name: "v1.1.0", url: RELEASE("v1.1.0"), publishedAt: at(1).toISOString() },
    { tag: "v1.0.0", name: "First release", url: RELEASE("v1.0.0"), publishedAt: at(3).toISOString() },
  ]);
  noCredential(f.requests);
  const down = fakeFetch(() => ({ status: 500, body: "" }));
  await assert.rejects(source(down.fetch).releases());
});

test("a repository that is not plain owner/name is refused", () => {
  const f = fakeFetch(() => ({ status: 200, body: "" }));
  for (const bad of ["acme", "acme/widget/x", "../x", "acme/wid get", "acme/widget?x", "", "acme/.."]) {
    assert.throws(() => githubResultSource({ fetch: f.fetch as any, repository: bad, factoryRepository: FACTORY }), `repository ${bad}`);
    assert.throws(() => githubResultSource({ fetch: f.fetch as any, repository: REPO, factoryRepository: bad }), `factory ${bad}`);
  }
});

// The deployed bundle, loaded as Lambda loads it, with a fake runtime and SDK (see tests/J-705/github-source.test.ts).
const MODEL = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
const BASE: ConsoleConfig = { region: "us-east-1", accountId: "123456789012", modelIds: [MODEL], frontReservedConcurrency: 2 };
const FRONT = { ownerId: 14298783, clientId: "Iv1.fixtureclient", repository: FACTORY, chatModelId: MODEL };
const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const ENV = {
  DRAFTS_TABLE: "drafts-table", SIGNING_KEY_ARN: "arn:signing", CLIENT_SECRET_ARN: "arn:client", OWNER_ID: "14298783",
  GITHUB_CLIENT_ID: "Iv1.fixtureclient", REPOSITORY: FACTORY, MODEL_ID: MODEL,
};

function loadDeployed(env: Record<string, string>, serve: (url: string) => { status: number; body: string }) {
  const code = factoryConsole({ ...BASE, front: FRONT }).Resources.FrontFunction!.Properties.Code.ZipFile as string;
  const command = (name: string) => ({ [name]: class { input: any; constructor(input: any) { this.input = input; } } })[name]!;
  const client = (answer: (c: string, input: any) => any) => class { constructor(_: unknown) {} async send(cmd: any) { return answer(cmd.constructor.name, cmd.input); } };
  const modules: Record<string, any> = {
    "@aws-sdk/client-secrets-manager": {
      SecretsManagerClient: client((_c, input) => ({ SecretString: input.SecretId === "arn:signing" ? KEY : "fixture-client-secret-0123456789" })),
      GetSecretValueCommand: command("GetSecretValueCommand"),
    },
    "@aws-sdk/client-dynamodb": {
      DynamoDBClient: client(() => { throw new Error("results do not use DynamoDB"); }),
      GetItemCommand: command("GetItemCommand"), PutItemCommand: command("PutItemCommand"), UpdateItemCommand: command("UpdateItemCommand"),
    },
    "@aws-sdk/client-bedrock-runtime": {
      BedrockRuntimeClient: client(() => { throw new Error("results do not call a model"); }),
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
  vm.runInContext(code, context, { filename: "index.js" });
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

test("the deployed front, given a product repository, presents its delivered outcome from GitHub without a credential", async () => {
  const dir = await fixtureState();
  const f = loadDeployed({ ...ENV, STATUS_REPOSITORY: REPO, REQUIRED_CHECKS: "unit", STATUS_REF: "factory-state" }, (url) => {
    if (url.startsWith("https://api.github.com/repos/acme/widget/actions/runs")) return { status: 200, body: JSON.stringify({ workflow_runs: [] }) };
    if (url === "https://api.github.com/repos/acme/widget/pulls?state=closed&per_page=100") return { status: 200, body: JSON.stringify(GH_PULLS) };
    if (url === "https://api.github.com/repos/acme/widget/releases?per_page=30") return { status: 200, body: JSON.stringify(GH_RELEASES) };
    const state = "https://raw.githubusercontent.com/acme/widget/factory-state/state/";
    if (url.startsWith(state)) {
      const name = url.slice(state.length);
      return existsSync(join(dir, name)) ? { status: 200, body: readFileSync(join(dir, name), "utf8") } : { status: 404, body: "" };
    }
    const product = "https://raw.githubusercontent.com/acme/widget/main/";
    if (url === `${product}graph.md`) return { status: 200, body: GRAPH_MD };
    if (url.startsWith(product)) {
      const body = PRD_FILES[url.slice(product.length)];
      return body === undefined ? { status: 404, body: "" } : { status: 200, body };
    }
    const factory = "https://raw.githubusercontent.com/tjgionet/minimum-viable-factory/main/";
    if (url.startsWith(factory)) {
      const body = OUTCOME_FILES[url.slice(factory.length)];
      return body === undefined ? { status: 404, body: "" } : { status: 200, body };
    }
    return { status: 599, body: "unexpected" };
  });
  const r = await f.get("/results");
  assert.equal(r.status, 200, r.body);
  const j = JSON.parse(r.body);
  assert.deepEqual(j.outcomes.map((o: any) => [o.outcome, o.delivered]), [["outcomes/play.md", true], ["outcomes/extras.md", false], ["outcomes/elsewhere.md", false]]);
  assert.equal(j.outcomes[0].result.release.tag, "v1.0.0");

  const page = await f.get("/");
  assert.equal(page.status, 200);
  const start = page.body.indexOf(`<article data-outcome="outcomes/play.md"`);
  assert.ok(start >= 0);
  const play = page.body.slice(start, page.body.indexOf("</article>", start));
  for (const url of [PR(11), PR(12), RELEASE("v1.0.0"), PREVIEW_ESCAPED]) assert.ok(play.includes(`href="${url}"`), url);

  for (const q of f.requests) {
    assert.ok(
      q.url.startsWith("https://raw.githubusercontent.com/acme/widget/factory-state/state/") ||
      q.url.startsWith("https://raw.githubusercontent.com/acme/widget/main/") ||
      q.url.startsWith("https://raw.githubusercontent.com/tjgionet/minimum-viable-factory/main/outcomes/") ||
      q.url.startsWith("https://api.github.com/repos/acme/widget/"), q.url);
  }
  noCredential(f.requests);
});
