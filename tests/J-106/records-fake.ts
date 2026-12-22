// J-106: a fake GitHub for the gate's writes to a product's records, shared by the tests in this folder that need it.
// It holds one product repository: main (graph.md and its PRD, at BASE), the records branch, git objects, one merged
// implementation pull request like tictactoe#6, and its check runs. It answers only api.github.com, accepts only the
// gate app's JWT or an installation token limited to the one repository, and throws if anyone reads a pull request's
// title or body. Moving a branch is a fast-forward only: a ref update whose new commit does not descend from the
// branch's head is refused with 422, as GitHub does with force: false; a forced update fails the test.
// No key is in this file: tests generate one at run time. Locked once merged (ADR-0005).
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { BASE, FACTORY, GRAPH, PRD, PRD_PATH, PRODUCT } from "./fixture.ts";

export { BASE, FACTORY, GRAPH, PRD, PRD_PATH, PRODUCT };
export const API = "https://api.github.com";
export const SLUG = "factory-gate-tjgionet";
export const BOT = `${SLUG}[bot]`;
export const APP_ID = 6299091;
export const T0 = new Date("2026-12-19T18:00:00Z");
export const BRANCH = "factory-state";
/** The merged implementation pull request of J-1: its head and merge commits, like tictactoe#6. */
export const HEAD = "189befdd3b37604d6f7101ed7369b5444c9312d4";
export const MERGE = "fbd9671395a5f2c476c4e595658ce12804156986";
export const RUN_LINK = "https://github.com/tjgionet/tictactoe/actions/runs/50508957201/job/155848713401";
export const COMPLETED = "2026-12-19T16:07:32Z";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
export const PRIVATE = privateKey.export({ type: "pkcs1", format: "pem" }).toString();

export const appOptions = (g: Fake, factoryRepository = FACTORY, now = T0) =>
  ({ fetch: g.fetch as any, appId: APP_ID, privateKey: PRIVATE, factoryRepository, now: () => now });

const sha = (s: string) => createHash("sha1").update(s).digest("hex");

export interface Pull {
  number: number;
  state: string;
  merged: boolean;
  merge_commit_sha: string | null;
  merged_by: { login: string } | null;
  user: { login: string };
  base: { ref: string };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  files: { filename: string; status: string }[];
}

export interface CheckRun { name: string; status: string; conclusion: string | null; html_url?: string | undefined; completed_at?: string | null | undefined }

export interface World {
  installations: { id: number; selection: "selected" | "all"; repositories: string[] }[];
  /** Files of main at BASE. */
  main: Record<string, string>;
  /** Files of the pull request's head commit, HEAD. */
  headFiles: Record<string, string>;
  pulls: Record<string, Pull>;
  checks: Record<string, CheckRun[]>;
  /** What /compare/<merge commit>...<main> says. */
  compare: string;
  refs: Record<string, string>;
  /** Runs once, just before the next update of the records branch is applied: another writer moving it first. */
  interfere?: (() => void) | undefined;
  /** Every ref update the fake refused as not a fast-forward. */
  refused: number;
}

export type Call = { method: string; path: string; query: string; auth: string; body: any };
export type Fake = ReturnType<typeof github>;

export const J1_PULL = (): Pull => ({
  number: 6, state: "closed", merged: true, merge_commit_sha: MERGE, merged_by: { login: BOT }, user: { login: BOT },
  base: { ref: "main" }, head: { ref: "factory/j-1/code-e94e604994e8", sha: HEAD, repo: { full_name: PRODUCT } },
  files: [{ filename: "index.html", status: "added" }, { filename: "src/main.ts", status: "added" }, { filename: "src/style.css", status: "added" }],
});
export const TEST_CHECK = (o: Partial<CheckRun> = {}): CheckRun =>
  ({ name: "test", status: "completed", conclusion: "success", html_url: RUN_LINK, completed_at: COMPLETED, ...o });
/** The product's type check (ADR-0027, J-108): required beside `test` for a job to be proven. */
export const TYPECHECK_LINK = "https://github.com/tjgionet/tictactoe/actions/runs/50508957201/job/155848713777";
export const TYPECHECK_CHECK = (o: Partial<CheckRun> = {}): CheckRun =>
  ({ name: "typecheck", status: "completed", conclusion: "success", html_url: TYPECHECK_LINK, completed_at: COMPLETED, ...o });
export const J1_TESTS = { "tests/J-1/scaffold.test.ts": "// J-1's tests\n" };

export function github(w: Partial<World> = {}) {
  const trees = new Map<string, Record<string, string>>();
  const commits = new Map<string, { tree: string; parents: string[]; message: string }>();
  const blobs = new Map<string, string>();
  const addTree = (files: Record<string, string>) => {
    const t = sha(`tree ${JSON.stringify(Object.entries(files).sort())}`);
    trees.set(t, { ...files });
    for (const c of Object.values(files)) blobs.set(sha(`blob ${c}`), c);
    return t;
  };
  const addCommit = (tree: string, parents: string[], message: string) => {
    const c = sha(`commit ${tree} ${parents.join(",")} ${message} ${commits.size}`);
    commits.set(c, { tree, parents, message });
    return c;
  };
  const world: World = {
    installations: [{ id: 41, selection: "selected", repositories: [PRODUCT] }],
    main: { "graph.md": GRAPH, [PRD_PATH]: PRD, ...J1_TESTS },
    headFiles: { "graph.md": GRAPH, [PRD_PATH]: PRD, ...J1_TESTS, "index.html": "<!doctype html>\n", "src/main.ts": "export {};\n", "src/style.css": "\n" },
    pulls: { "6": J1_PULL() },
    checks: { [HEAD]: [TEST_CHECK(), TYPECHECK_CHECK()] },
    compare: "ahead",
    refs: {},
    refused: 0,
    ...w,
  };
  world.refs = { main: BASE, ...world.refs };
  commits.set(BASE, { tree: addTree(world.main), parents: [], message: "main" });
  commits.set(HEAD, { tree: addTree(world.headFiles), parents: [BASE], message: "head" });

  const calls: Call[] = [];
  const tokens = new Map<string, { installation: number; repositories?: string[]; permissions?: unknown }>();

  /** The files of the records branch's head, or undefined if it does not exist. */
  const recordsFiles = (): Record<string, string> | undefined => {
    const head = world.refs[BRANCH];
    return head === undefined ? undefined : trees.get(commits.get(head)!.tree);
  };
  /** Another writer (the gate in another job) commits to the records branch, fast-forward. */
  const commitRecords = (files: Record<string, string>, message = "another writer") => {
    const head = world.refs[BRANCH];
    world.refs[BRANCH] = addCommit(addTree(files), head ? [head] : [], message);
  };
  const descends = (c: string, ancestor: string): boolean => {
    if (c === ancestor) return true;
    return (commits.get(c)?.parents ?? []).some((p) => descends(p, ancestor));
  };
  const history = (branch = BRANCH): string[] => {
    const out: string[] = [];
    for (let c = world.refs[branch]; c !== undefined; c = commits.get(c)?.parents[0]) out.push(c);
    return out;
  };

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
    // Reads of a public repository need no credential; every write needs a token limited to the repository.
    if (call.auth !== "" && !tok) return json(401, { message: "Bad credentials" });
    if (call.method === "GET" && call.path === "/installation/repositories") {
      if (!tok) return json(401, {});
      const i = world.installations.find((x) => x.id === tok.installation)!;
      return json(200, { repositories: i.repositories.map((full_name) => ({ full_name })) });
    }
    const repo = /^\/repos\/([^/]+\/[^/]+)/.exec(call.path)?.[1];
    if (repo === undefined) return json(404, {});
    if (tok && (!tok.repositories || tok.repositories.length !== 1 || tok.repositories[0] !== repo.split("/")[1])) return json(403, { message: "token not limited to this repository" });
    if (!tok && call.method !== "GET") return json(401, { message: "Requires authentication" });
    if (repo !== PRODUCT) return json(404, {});
    const rest = call.path.slice(`/repos/${PRODUCT}`.length);
    const q = new URLSearchParams(u.search);

    const ref = /^\/git\/ref\/heads\/(.+)$/.exec(rest);
    if (call.method === "GET" && ref) {
      const c = world.refs[ref[1]!];
      return c === undefined ? json(404, { message: "Not Found" }) : json(200, { ref: `refs/heads/${ref[1]}`, object: { sha: c, type: "commit" } });
    }
    const commit = /^\/git\/commits\/([0-9a-f]{40})$/.exec(rest);
    if (call.method === "GET" && commit) {
      const c = commits.get(commit[1]!);
      return c ? json(200, { sha: commit[1], tree: { sha: c.tree }, parents: c.parents.map((p) => ({ sha: p })) }) : json(404, {});
    }
    const tree = /^\/git\/trees\/([0-9a-f]{40})$/.exec(rest);
    if (call.method === "GET" && tree) {
      const files = tree[1] === HEAD ? trees.get(addTree(world.headFiles)) : trees.get(tree[1]!) ?? (commits.has(tree[1]!) ? trees.get(commits.get(tree[1]!)!.tree) : undefined);
      if (!files) return json(404, {});
      assert.equal(q.get("recursive"), "1", "a tree is read whole");
      return json(200, { sha: tree[1], truncated: false, tree: Object.keys(files).sort().map((path) => ({ path, mode: "100644", type: "blob", sha: sha(`blob ${files[path]}`) })) });
    }
    const blob = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(rest);
    if (call.method === "GET" && blob) {
      const c = blobs.get(blob[1]!);
      return c === undefined ? json(404, {}) : json(200, { sha: blob[1], encoding: "base64", content: Buffer.from(c).toString("base64") });
    }
    if (call.method === "POST" && rest === "/git/trees") {
      const base = call.body.base_tree === undefined ? {} : trees.get(call.body.base_tree);
      if (!base) return json(422, { message: "base tree not found" });
      const files = { ...base };
      for (const e of call.body.tree) {
        assert.equal(e.type, "blob");
        assert.equal(typeof e.content, "string");
        files[e.path] = e.content;
      }
      return json(201, { sha: addTree(files) });
    }
    if (call.method === "POST" && rest === "/git/commits") {
      if (!trees.has(call.body.tree)) return json(422, {});
      return json(201, { sha: addCommit(call.body.tree, call.body.parents, call.body.message) });
    }
    if (call.method === "POST" && rest === "/git/refs") {
      const name = String(call.body.ref).replace(/^refs\/heads\//, "");
      if (name === BRANCH && world.interfere) { const f = world.interfere; world.interfere = undefined; f(); }
      if (world.refs[name] !== undefined) { world.refused++; return json(422, { message: "Reference already exists" }); }
      if (!commits.has(call.body.sha)) return json(422, {});
      world.refs[name] = call.body.sha;
      return json(201, {});
    }
    const move = /^\/git\/refs\/heads\/(.+)$/.exec(rest);
    if (call.method === "PATCH" && move) {
      const name = move[1]!;
      assert.notEqual(call.body.force, true, "a branch is never force-moved");
      if (name === BRANCH && world.interfere) { const f = world.interfere; world.interfere = undefined; f(); }
      const current = world.refs[name];
      if (current === undefined) return json(422, { message: "Reference does not exist" });
      if (!descends(call.body.sha, current)) { world.refused++; return json(422, { message: "Update is not a fast forward" }); }
      world.refs[name] = call.body.sha;
      return json(200, {});
    }
    const contents = /^\/contents\/(.+)$/.exec(rest);
    if (contents && call.method === "GET") {
      const path = contents[1]!.split("/").map(decodeURIComponent).join("/");
      const r = q.get("ref") ?? "main";
      const c = r === "main" || r === BASE ? world.main : r === HEAD ? world.headFiles : undefined;
      const text = c?.[path];
      if (text === undefined) {
        const inside = Object.keys(c ?? {}).filter((k) => k.startsWith(`${path}/`));
        return inside.length > 0 ? json(200, inside.map((k) => ({ path: k, type: "file" }))) : json(404, {});
      }
      return json(200, { path, sha: sha(`blob ${text}`), encoding: "base64", content: Buffer.from(text).toString("base64") });
    }
    if (contents && call.method === "PUT") return json(200, {});
    if (call.method === "POST" && rest === "/pulls") return json(201, { number: 9, html_url: `https://github.com/${PRODUCT}/pull/9` });
    const pull = /^\/pulls\/(\d+)$/.exec(rest);
    if (call.method === "GET" && pull) {
      const p = world.pulls[pull[1]!];
      if (!p) return json(404, {});
      const { files: _files, ...answer } = structuredClone(p);
      for (const field of ["body", "title"]) {
        Object.defineProperty(answer, field, { enumerable: false, get() { throw new Error(`the gate read the pull request's ${field}`); } });
      }
      return { ok: true, status: 200, json: async () => answer } as unknown as Response;
    }
    const pullFiles = /^\/pulls\/(\d+)\/files$/.exec(rest);
    if (call.method === "GET" && pullFiles) {
      const p = world.pulls[pullFiles[1]!];
      return p ? json(200, p.files) : json(404, {});
    }
    const cmp = /^\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(rest);
    if (call.method === "GET" && cmp) return json(200, { status: cmp[2] === BASE ? world.compare : "diverged" });
    const checks = /^\/commits\/([0-9a-f]{40})\/check-runs$/.exec(rest);
    if (call.method === "GET" && checks) {
      const runs = world.checks[checks[1]!] ?? [];
      return json(200, { total_count: runs.length, check_runs: runs });
    }
    return json(404, {});
  };

  return { calls, fetch, world, recordsFiles, commitRecords, history, commits };
}

/** The writes the gate made, other than asking for tokens. */
export const writes = (g: Fake) => g.calls.filter((c) => c.method !== "GET" && !c.path.endsWith("/access_tokens"));

/** A product repository's records texts, as a reader for productStore. */
export const reader = (files: Record<string, string> | undefined) => (f: string) => files?.[`state/${f}`];

/** One JSON Lines line of a state record. */
export const line = (op: unknown) => JSON.stringify(op) + "\n";
