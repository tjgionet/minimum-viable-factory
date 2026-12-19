// J-102: the gate writes a product's jobs into its product repository, through the gate GitHub App (PRD-001,
// ADR-0022 points 3, 5 and 6, ADR-0004, H3). The product owner's checked patch (src/product-owner/product-owner.ts)
// is applied here: on a jobs/ branch, as one pull request, merged by the gate only once it is exactly the patch and
// every check on it has passed.
//   - The app must be installed only on chosen product repositories: never on all repositories, never on this one.
//   - Each write uses a token limited to the one product repository and to contents, pull requests and checks.
//   - The patch is refused if the product's graph.md moved since the patch was built, or its PRD file already exists.
//   - The gate merges only the app's own pull request, still at the commit it checked, holding exactly the patch.
// The test makes a throwaway RSA key at run time, so no file holds anything shaped like a key. No network calls.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is src/gate/product-writer.ts. It exports:
//   WRITER_REFUSALS                                   the reason codes (ADR-0015)
//   jobsBranch(patch) -> "jobs/prd-nnn"               from the patch's one prd/ file
//   productWriter({ fetch, appId, privateKey, factoryRepository, now }) -> {
//     granted(): Promise<{ ok: true, repositories } | { ok: false, reason, detail }>
//     apply(patch): Promise<string>                   the pull request's address (a ProductRepositoryWriter)
//     merge(prUrl, patch): Promise<{ status: "merged", sha } | { status: "pending", detail }
//                                  | { status: "refused", reason, detail }>
//   }
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify, createHash } from "node:crypto";
import { WRITER_REFUSALS, jobsBranch, productWriter } from "../../src/gate/product-writer.ts";
import type { ProductPatch } from "../../src/product-owner/product-owner.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PRIVATE = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const FACTORY = "tjgionet/minimum-viable-factory";
const PRODUCT = "tjgionet/tictactoe";
const OTHER = "tjgionet/other-product";
const SLUG = "factory-gate-tjgionet";
const APP_ID = 6299091;
const T0 = new Date("2026-12-19T12:00:00Z");
const API = "https://api.github.com";
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const MAIN = "a".repeat(40);
const HEAD = "c".repeat(40);

const OLD_GRAPH = "# Graph\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n";
const NEW_GRAPH = OLD_GRAPH + "| J-1 | Board | | `src/board.ts` | open |\n";
const PRD_PATH = "prd/PRD-001-tic-tac-toe.md";
const PRD = "# PRD-001: Tic Tac Toe\n";

function patch(o: Partial<ProductPatch> = {}): ProductPatch {
  return {
    repository: PRODUCT,
    outcome: "outcomes/tic-tac-toe.md",
    baseGraphSha256: sha256(OLD_GRAPH),
    title: "PRD-001: jobs for Tic Tac Toe",
    files: [{ path: "graph.md", content: NEW_GRAPH }, { path: PRD_PATH, content: PRD }],
    ...o,
  };
}

type Call = { method: string; path: string; query: string; auth: string; body: any };
interface World {
  installations: { id: number; selection: "selected" | "all"; repositories: string[] }[];
  main: Record<string, string>;
  branches: Record<string, Record<string, string>>;
  pr?: { number: number; state: string; base: string; head: string; headRepo: string; user: string; headSha: string; files?: string[] };
  headContent?: Record<string, string>;
  checks: { status: string; conclusion: string | null }[];
  mergeStatus: number;
}

function github(w: Partial<World> = {}) {
  const world: World = {
    installations: [{ id: 41, selection: "selected", repositories: [PRODUCT] }],
    main: { "graph.md": OLD_GRAPH },
    branches: {},
    checks: [{ status: "completed", conclusion: "success" }],
    mergeStatus: 200,
    ...w,
  };
  const calls: Call[] = [];
  const tokens = new Map<string, { installation: number; repositories?: string[] }>();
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
    const repoOf = (p: string) => /^\/repos\/([^/]+\/[^/]+)/.exec(p)?.[1];

    // As the app (JWT).
    if (call.method === "GET" && call.path === "/app") return isJwt ? json(200, { id: APP_ID, slug: SLUG }) : json(401, {});
    if (call.method === "GET" && call.path === "/app/installations") {
      return isJwt ? json(200, world.installations.map((i) => ({ id: i.id, repository_selection: i.selection, account: { login: "tjgionet" } }))) : json(401, {});
    }
    const inst = /^\/repos\/([^/]+\/[^/]+)\/installation$/.exec(call.path);
    if (call.method === "GET" && inst) {
      if (!isJwt) return json(401, {});
      const i = world.installations.find((x) => x.selection === "all" || x.repositories.includes(inst[1]!));
      return i ? json(200, { id: i.id }) : json(404, { message: "Not Found" });
    }
    const at = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(call.path);
    if (call.method === "POST" && at) {
      if (!isJwt) return json(401, {});
      const t = `ghs_fixture${tokens.size}`;
      tokens.set(t, { installation: Number(at[1]), repositories: call.body?.repositories });
      return json(201, { token: t });
    }
    // As an installation.
    if (!tok) return json(401, { message: "Bad credentials" });
    if (call.method === "GET" && call.path === "/installation/repositories") {
      const i = world.installations.find((x) => x.id === tok.installation)!;
      return json(200, { total_count: i.repositories.length, repositories: i.repositories.map((full_name) => ({ full_name })) });
    }
    const repo = repoOf(call.path);
    if (repo === undefined) return json(404, {});
    if (tok.repositories && !tok.repositories.includes(repo.split("/")[1]!)) return json(403, { message: "token not for this repository" });
    if (repo !== PRODUCT) return json(404, {});
    const rest = call.path.slice(`/repos/${PRODUCT}`.length);
    if (call.method === "GET" && rest === "/git/ref/heads/main") return json(200, { object: { sha: MAIN } });
    if (call.method === "POST" && rest === "/git/refs") {
      const b = String(call.body.ref).replace(/^refs\/heads\//, "");
      if (world.branches[b]) return json(422, { message: "Reference already exists" });
      world.branches[b] = { ...world.main };
      return json(201, {});
    }
    const contents = /^\/contents\/(.+)$/.exec(rest);
    if (contents) {
      const path = decodeURIComponent(contents[1]!);
      const ref = new URLSearchParams(u.search).get("ref") ?? "main";
      if (call.method === "GET") {
        const files = ref === "main" ? world.main : ref === HEAD ? (world.headContent ?? {}) : world.branches[ref];
        const c = files?.[path];
        return c === undefined ? json(404, { message: "Not Found" })
          : json(200, { path, sha: `blob-${sha256(c).slice(0, 8)}`, encoding: "base64", content: Buffer.from(c).toString("base64") });
      }
      if (call.method === "PUT") {
        const files = world.branches[call.body.branch];
        if (!files) return json(404, {});
        if (files[path] !== undefined && call.body.sha !== `blob-${sha256(files[path]!).slice(0, 8)}`) return json(409, { message: "sha mismatch" });
        files[path] = Buffer.from(call.body.content, "base64").toString("utf8");
        return json(200, {});
      }
    }
    if (call.method === "POST" && rest === "/pulls") {
      world.pr = { number: 7, state: "open", base: call.body.base, head: call.body.head, headRepo: PRODUCT, user: `${SLUG}[bot]`, headSha: HEAD };
      world.headContent = { ...world.branches[call.body.head] };
      return json(201, { number: 7, html_url: `https://github.com/${PRODUCT}/pull/7` });
    }
    if (call.method === "GET" && rest === "/pulls/7" && world.pr) {
      const p = world.pr;
      const answer = { number: 7, state: p.state, user: { login: p.user }, base: { ref: p.base, repo: { full_name: PRODUCT } }, head: { ref: p.head, sha: p.headSha, repo: { full_name: p.headRepo } } };
      // The gate reads pull request metadata only (tests/J-101/outcomes.test.ts): its description and title throw.
      for (const field of ["body", "title"]) {
        Object.defineProperty(answer, field, { enumerable: false, get() { throw new Error(`the gate read the pull request's ${field}`); } });
      }
      return { ok: true, status: 200, json: async () => answer } as unknown as Response;
    }
    if (call.method === "GET" && rest === "/pulls/7/files" && world.pr) {
      const names = world.pr.files ?? Object.keys(world.headContent ?? {}).filter((k) => world.headContent![k] !== world.main[k]);
      return json(200, names.map((filename) => ({ filename, status: world.main[filename] === undefined ? "added" : "modified" })));
    }
    if (call.method === "GET" && rest === `/commits/${HEAD}/check-runs`) {
      return json(200, { total_count: world.checks.length, check_runs: world.checks.map((c, i) => ({ name: `check-${i}`, ...c })) });
    }
    if (call.method === "PUT" && rest === "/pulls/7/merge") {
      if (world.mergeStatus !== 200) return json(world.mergeStatus, { message: "not mergeable" });
      return json(200, { merged: true, sha: "d".repeat(40) });
    }
    return json(404, { message: "Not Found" });
  };
  return { calls, fetch, world };
}

const writer = (g: ReturnType<typeof github>, factoryRepository = FACTORY) =>
  productWriter({ fetch: g.fetch as any, appId: APP_ID, privateKey: PRIVATE, factoryRepository, now: () => T0 });

const writes = (g: ReturnType<typeof github>) => g.calls.filter((c) => c.method !== "GET" && !c.path.endsWith("/access_tokens"));

// ---- which repositories the gate may write to ----

test("granted lists the product repositories the gate app is installed on", async () => {
  const g = github({ installations: [{ id: 41, selection: "selected", repositories: [PRODUCT] }, { id: 42, selection: "selected", repositories: [OTHER] }] });
  assert.deepEqual(await writer(g).granted(), { ok: true, repositories: [PRODUCT, OTHER] });
  for (const t of g.calls.filter((c) => c.path.endsWith("/access_tokens"))) {
    assert.deepEqual(t.body, { permissions: { metadata: "read" } }, "listing needs only metadata");
  }
  assert.equal(writes(g).length, 0);
});

test("an app installed on this factory repository, or on all repositories, is refused before anything else", async () => {
  for (const [installations, reason] of [
    [[{ id: 41, selection: "selected", repositories: [PRODUCT, FACTORY] }], WRITER_REFUSALS.installedOnFactory],
    [[{ id: 41, selection: "selected", repositories: [PRODUCT] }, { id: 43, selection: "selected", repositories: ["TJGionet/Minimum-Viable-Factory"] }], WRITER_REFUSALS.installedOnFactory],
    [[{ id: 41, selection: "all", repositories: [PRODUCT] }], WRITER_REFUSALS.allRepositories],
  ] as const) {
    const g = github({ installations: installations as any });
    const r = await writer(g).granted();
    assert.equal(r.ok, false);
    assert.equal((r as any).reason, reason);
    await assert.rejects(writer(g).apply(patch()), new RegExp(reason), "apply checks the installations too");
    assert.equal(writes(g).length, 0);
  }
});

// ---- applying a patch ----

test("a patch is written to a jobs/ branch and opened as one pull request into main", async () => {
  const g = github();
  const url = await writer(g).apply(patch());
  assert.equal(url, `https://github.com/${PRODUCT}/pull/7`);
  assert.equal(jobsBranch(patch()), "jobs/prd-001");
  assert.throws(() => jobsBranch(patch({ files: [{ path: PRD_PATH, content: PRD }, { path: "prd/PRD-002-x.md", content: "x" }] })), "one PRD per patch");
  assert.throws(() => jobsBranch(patch({ files: [{ path: "graph.md", content: NEW_GRAPH }] })), "a patch without a PRD has no branch");
  assert.deepEqual(g.world.branches["jobs/prd-001"], { "graph.md": NEW_GRAPH, [PRD_PATH]: PRD });
  assert.deepEqual(g.world.main, { "graph.md": OLD_GRAPH }, "main is not written");
  const pr = g.calls.find((c) => c.method === "POST" && c.path.endsWith("/pulls"))!;
  assert.equal(pr.body.head, "jobs/prd-001");
  assert.equal(pr.body.base, "main");
  assert.equal(pr.body.title, patch().title);
  assert.ok(String(pr.body.body).includes("outcomes/tic-tac-toe.md") && String(pr.body.body).includes(FACTORY), "the pull request names its outcome");
  for (const w of writes(g)) {
    assert.ok(w.path.startsWith(`/repos/${PRODUCT}/`), `writes only to the product repository: ${w.path}`);
    if (w.method === "PUT") assert.equal(w.body.branch, "jobs/prd-001");
  }
});

test("every write uses a token limited to the one product repository and the gate's three permissions", async () => {
  const g = github();
  await writer(g).apply(patch());
  const tokenCalls = g.calls.filter((c) => c.path.endsWith("/access_tokens") && c.body?.repositories !== undefined);
  assert.ok(tokenCalls.length >= 1);
  for (const t of tokenCalls) {
    assert.deepEqual(t.body, { repositories: ["tictactoe"], permissions: { contents: "write", pull_requests: "write", checks: "read" } });
  }
  const unscoped = g.calls.filter((c) => c.path.endsWith("/access_tokens") && c.body?.repositories === undefined);
  for (const t of unscoped) assert.deepEqual(t.body, { permissions: { metadata: "read" } }, "the only unscoped token is the listing one");
});

test("the app JWT is short-lived and signed with the gate's key", async () => {
  const g = github();
  await writer(g).granted();
  const jwt = g.calls.find((c) => c.path === "/app/installations")!.auth.replace(/^Bearer /, "");
  const [h, p, s] = jwt.split(".");
  const payload = JSON.parse(Buffer.from(p!, "base64url").toString());
  assert.equal(payload.iss, String(APP_ID));
  const now = Math.floor(T0.getTime() / 1000);
  assert.ok(payload.iat <= now && payload.exp > now && payload.exp - payload.iat <= 600);
  assert.ok(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s!, "base64url")));
});

test("a product without a graph yet takes a patch built on none", async () => {
  const g = github({ main: {} });
  await writer(g).apply(patch({ baseGraphSha256: null }));
  assert.equal(g.world.branches["jobs/prd-001"]!["graph.md"], NEW_GRAPH);
});

test("a patch built on a graph that has since moved, or on none when one now exists, is refused before any write", async () => {
  for (const [main, base] of [
    [{ "graph.md": OLD_GRAPH + "| J-9 | Other | | | open |\n" }, sha256(OLD_GRAPH)],
    [{ "graph.md": OLD_GRAPH }, null],
    [{}, sha256(OLD_GRAPH)],
  ] as const) {
    const g = github({ main: { ...main } });
    await assert.rejects(writer(g).apply(patch({ baseGraphSha256: base })), new RegExp(WRITER_REFUSALS.graphMoved));
    assert.equal(writes(g).length, 0);
  }
});

test("a PRD file that already exists on main is refused before any write", async () => {
  const g = github({ main: { "graph.md": OLD_GRAPH, [PRD_PATH]: "# old\n" } });
  await assert.rejects(writer(g).apply(patch()), new RegExp(WRITER_REFUSALS.prdExists));
  assert.equal(writes(g).length, 0);
});

test("a patch that fails the product owner's own check is refused before any call", async () => {
  for (const p of [
    patch({ repository: FACTORY }),
    patch({ repository: OTHER }),
    patch({ files: [{ path: ".github/workflows/x.yml", content: "x" }, { path: PRD_PATH, content: PRD }] }),
    patch({ files: [{ path: "graph.md", content: NEW_GRAPH }] }),
    patch({ files: [{ path: "graph.md", content: NEW_GRAPH }, { path: PRD_PATH, content: PRD }, { path: "prd/PRD-002-x.md", content: "x" }] }),
    patch({ files: [{ path: "prd/notes.md", content: "x" }, { path: PRD_PATH, content: PRD }] }),
  ]) {
    const g = github();
    await assert.rejects(writer(g).apply(p), new RegExp(WRITER_REFUSALS.badPatch), JSON.stringify(p.files.map((f) => f.path)) + p.repository);
    assert.equal(writes(g).length, 0);
  }
});

test("an existing jobs/ branch is not reused", async () => {
  const g = github({ branches: { "jobs/prd-001": { "graph.md": "tampered" } } });
  await assert.rejects(writer(g).apply(patch()));
  assert.equal(g.calls.filter((c) => c.method === "PUT").length, 0);
});

// ---- merging it ----

async function opened(w: Partial<World> = {}) {
  const g = github(w);
  const url = await writer(g).apply(patch());
  return { g, url };
}

test("the gate merges its own pull request once every check has passed, at the commit it checked", async () => {
  const { g, url } = await opened();
  const r = await writer(g).merge(url, patch());
  assert.deepEqual(r, { status: "merged", sha: "d".repeat(40) });
  const m = g.calls.find((c) => c.method === "PUT" && c.path.endsWith("/pulls/7/merge"))!;
  assert.equal(m.body.sha, HEAD, "pinned to the head it checked");
});

test("a product with no checks yet is merged; a check still running waits; a failed check is refused", async () => {
  {
    const { g, url } = await opened({ checks: [] });
    assert.equal((await writer(g).merge(url, patch())).status, "merged");
  }
  for (const c of [{ status: "in_progress", conclusion: null }, { status: "queued", conclusion: null }]) {
    const { g, url } = await opened({ checks: [{ status: "completed", conclusion: "success" }, c] });
    assert.equal((await writer(g).merge(url, patch())).status, "pending");
    assert.equal(g.calls.filter((x) => x.path.endsWith("/merge")).length, 0);
  }
  for (const conclusion of ["failure", "cancelled", "timed_out", "action_required", "stale"]) {
    const { g, url } = await opened({ checks: [{ status: "completed", conclusion }] });
    const r = await writer(g).merge(url, patch());
    assert.deepEqual([r.status, (r as any).reason], ["refused", WRITER_REFUSALS.checkFailed], conclusion);
    assert.equal(g.calls.filter((x) => x.path.endsWith("/merge")).length, 0);
  }
  for (const conclusion of ["neutral", "skipped"]) {
    const { g, url } = await opened({ checks: [{ status: "completed", conclusion }] });
    assert.equal((await writer(g).merge(url, patch())).status, "merged", conclusion);
  }
});

test("a pull request that is not exactly the gate's patch is never merged", async () => {
  const cases: [string, (w: World) => void][] = [
    ["closed", (w) => { w.pr!.state = "closed"; }],
    ["another base", (w) => { w.pr!.base = "release"; }],
    ["another branch", (w) => { w.pr!.head = "jobs/prd-002"; }],
    ["from a fork", (w) => { w.pr!.headRepo = "someone/tictactoe"; }],
    ["opened by someone else", (w) => { w.pr!.user = "tjgionet"; }],
    ["an extra file", (w) => { w.pr!.files = ["graph.md", PRD_PATH, "src/x.ts"]; w.headContent!["src/x.ts"] = "x"; }],
    ["a missing file", (w) => { w.pr!.files = ["graph.md"]; }],
    ["changed content", (w) => { w.headContent!["graph.md"] = NEW_GRAPH + "| J-99 | Sneaked in | | | open |\n"; }],
  ];
  for (const [name, change] of cases) {
    const { g, url } = await opened();
    change(g.world);
    const r = await writer(g).merge(url, patch());
    assert.equal(r.status, "refused", name);
    assert.equal(g.calls.filter((x) => x.path.endsWith("/merge")).length, 0, name);
  }
});

test("a pull request address in another repository is refused without a call", async () => {
  const g = github();
  for (const url of [`https://github.com/${FACTORY}/pull/7`, `https://github.com/${OTHER}/pull/7`, "https://example.com/tjgionet/tictactoe/pull/7", `https://github.com/${PRODUCT}/pull/x`]) {
    const r = await writer(g).merge(url, patch());
    assert.equal(r.status, "refused", url);
  }
  assert.equal(g.calls.length, 0);
});

test("the graph moving on main after the pull request was opened stops the merge", async () => {
  const { g, url } = await opened();
  g.world.main["graph.md"] = OLD_GRAPH + "| J-9 | Other | | | open |\n";
  const r = await writer(g).merge(url, patch());
  assert.deepEqual([r.status, (r as any).reason], ["refused", WRITER_REFUSALS.graphMoved]);
});

test("a merge GitHub refuses is reported, not retried", async () => {
  const { g, url } = await opened({ mergeStatus: 409 });
  const r = await writer(g).merge(url, patch());
  assert.equal(r.status, "refused");
  assert.equal(g.calls.filter((x) => x.path.endsWith("/merge")).length, 1);
});
