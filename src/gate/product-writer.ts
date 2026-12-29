// J-102: the gate writes a product's jobs into its product repository through the gate GitHub App (PRD-001,
// ADR-0022 points 3, 5 and 6, ADR-0004, H3). It applies only a patch that passes the product owner's check, on a
// jobs/ branch, as one pull request; and it merges only that pull request, unchanged, once every check has passed.
// The app must be installed only on chosen product repositories: never on all, never on this factory repository.
// Every write uses a token limited to the one product repository. Tests: tests/J-102/product-writer.test.ts.
import { appJwt } from "../console/github-write.ts";
import { sha256Hex } from "../console/diff.ts";
import { checkProductPatch, type ProductPatch } from "../product-owner/product-owner.ts";

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>;

/** The reason codes (ADR-0015). */
export const WRITER_REFUSALS = {
  installedOnFactory: "installed_on_factory",
  allRepositories: "installed_on_all_repositories",
  badPatch: "bad_patch",
  graphMoved: "graph_moved",
  prdExists: "prd_exists",
  notTheGatePr: "not_the_gate_pr",
  checkFailed: "check_failed",
  mergeRefused: "merge_refused",
} as const;
export type WriterRefusal = (typeof WRITER_REFUSALS)[keyof typeof WRITER_REFUSALS];
type Refused = { ok: false; reason: WriterRefusal; detail: string };
export type MergeResult<R extends string = WriterRefusal> = { status: "merged"; sha: string } | { status: "pending"; detail: string } | { status: "refused"; reason: R; detail: string };

const API = "https://api.github.com";
const HEADERS = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-gate" };
const WRITE_PERMISSIONS = { contents: "write", pull_requests: "write", checks: "read" } as const;
const PRD_FILE = /^prd\/(PRD-[0-9]{3,6})-[A-Za-z0-9._-]*\.md$/;
const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/pull\/([0-9]{1,9})$/;
const PASSED = new Set(["success", "neutral", "skipped"]);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The pull request's branch: jobs/ and the patch's one PRD ID, lowercase. */
export function jobsBranch(patch: ProductPatch): string {
  const prds = patch.files.map((f) => PRD_FILE.exec(f.path)?.[1]).filter((id) => id !== undefined);
  if (prds.length !== 1) throw new Error(`${WRITER_REFUSALS.badPatch}: a patch has exactly one prd/ file`);
  return `jobs/${prds[0]!.toLowerCase()}`;
}

class GateRefusal extends Error {
  readonly reason: WriterRefusal;
  constructor(reason: WriterRefusal, detail: string) {
    super(`${reason}: ${detail}`);
    this.reason = reason;
  }
}

/**
 * Asks again when a read (GET) loses its connection: a thrown network error, not a GitHub answer, which is returned
 * as it is. A write is never repeated, since it may have landed (live run 50974069872: "other side closed").
 */
export function withNetworkRetry(fetch: Fetch, o: { attempts: number; wait: (ms: number) => Promise<void> }): Fetch {
  return async (url, init) => {
    const read = (init?.method ?? "GET").toUpperCase() === "GET";
    for (let attempt = 1; ; attempt++) {
      try {
        return await fetch(url, init);
      } catch (e) {
        if (!read || attempt >= o.attempts) throw e;
        await o.wait(1000 * attempt);
      }
    }
  };
}

export interface GateAppOptions { fetch: Fetch; appId: number; privateKey: string; factoryRepository: string; now: () => Date }
export type RepositoryClient = Awaited<ReturnType<ReturnType<typeof gateAppClient>["repositoryClient"]>>;

/**
 * The gate app's GitHub access, shared by every gate writer: the repositories it is granted (refusing an install on
 * all repositories or on this factory repository), a client for one product repository with a token limited to it,
 * and the app's own bot login.
 */
export function gateAppClient(o: GateAppOptions) {
  o = { ...o, fetch: withNetworkRetry(o.fetch, { attempts: 3, wait: (ms) => new Promise((r) => setTimeout(r, ms)) }) };
  const asApp = (url: string, init: { method?: string; body?: unknown } = {}) => o.fetch(url, {
    method: init.method ?? "GET",
    headers: { ...HEADERS, authorization: `Bearer ${appJwt(o.appId, o.privateKey, o.now())}`, ...(init.body ? { "content-type": "application/json" } : {}) },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  const token = async (installation: number, body: Record<string, unknown>) => {
    const res = await asApp(`${API}/app/installations/${installation}/access_tokens`, { method: "POST", body });
    if (!res.ok) throw new Error(`GitHub refused the installation token (${res.status})`);
    const t = ((await res.json()) as { token?: unknown }).token;
    if (typeof t !== "string" || t === "") throw new Error("GitHub's token answer had no token");
    return t;
  };

  async function granted(): Promise<{ ok: true; repositories: string[] } | Refused> {
    const res = await asApp(`${API}/app/installations`);
    if (!res.ok) throw new Error(`GitHub refused the installation list (${res.status})`);
    const installations = (await res.json()) as { id: number; repository_selection: string }[];
    const repositories: string[] = [];
    for (const i of installations) {
      if (i.repository_selection !== "selected") {
        return { ok: false, reason: WRITER_REFUSALS.allRepositories, detail: "the gate app is installed on all repositories; install it only on product repositories (ADR-0022)" };
      }
      const t = await token(i.id, { permissions: { metadata: "read" } });
      const list = await o.fetch(`${API}/installation/repositories?per_page=100`, { headers: { ...HEADERS, authorization: `Bearer ${t}` } });
      if (!list.ok) throw new Error(`GitHub refused the repository list (${list.status})`);
      for (const r of ((await list.json()) as { repositories: { full_name: string }[] }).repositories) repositories.push(r.full_name);
    }
    if (repositories.some((r) => same(r, o.factoryRepository))) {
      return { ok: false, reason: WRITER_REFUSALS.installedOnFactory, detail: `the gate app is installed on ${o.factoryRepository}; it must never be (ADR-0022)` };
    }
    return { ok: true, repositories };
  }

  /** A client for one product repository, with a token limited to it (and to the writer's permissions, unless given). */
  async function repositoryClient(repository: string, permissions: Record<string, string> = WRITE_PERMISSIONS) {
    const [owner, name] = repository.split("/") as [string, string];
    const repo = `${API}/repos/${owner}/${name}`;
    const inst = await asApp(`${repo}/installation`);
    if (!inst.ok) throw new Error(`the gate app is not installed on ${repository} (${inst.status})`);
    const { id } = (await inst.json()) as { id: number };
    const t = await token(id, { repositories: [name], permissions: { ...permissions } });
    const call = (path: string, init: { method?: string; body?: unknown } = {}) => o.fetch(`${repo}${path}`, {
      method: init.method ?? "GET",
      headers: { ...HEADERS, authorization: `Bearer ${t}`, ...(init.body ? { "content-type": "application/json" } : {}) },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    });
    const contentsPath = (path: string) => `/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
    /** A file's text and blob SHA at a ref, or undefined if it is not there. */
    const read = async (path: string, ref: string) => {
      const res = await call(`${contentsPath(path)}?ref=${encodeURIComponent(ref)}`);
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`GitHub refused reading ${path} (${res.status})`);
      const f = (await res.json()) as { sha: string; content: string; encoding: string };
      return { sha: f.sha, text: Buffer.from(f.content, "base64").toString("utf8") };
    };
    return { call, contentsPath, read };
  }

  /** The login of the app's bot, which opens the gate's pull requests. */
  async function botLogin(): Promise<string> {
    const app = await asApp(`${API}/app`);
    if (!app.ok) throw new Error(`GitHub refused reading the app (${app.status})`);
    return `${((await app.json()) as { slug: string }).slug}[bot]`;
  }

  return { granted, repositoryClient, botLogin };
}

/**
 * A pull request's metadata, never its title or body (tests/J-101/outcomes.test.ts). Shared with src/gate/job-writer.ts
 * and src/gate/job-evidence.ts, which reads whether, by whom and as what commit it was merged.
 */
export interface PullMetadata {
  state: string; user: { login: string }; base: { ref: string };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  merged?: boolean; merge_commit_sha?: string | null; merged_by?: { login: string } | null;
}

export async function readPullMetadata(c: RepositoryClient, number: string): Promise<PullMetadata> {
  const res = await c.call(`/pulls/${number}`);
  if (!res.ok) throw new Error(`GitHub refused reading the pull request (${res.status})`);
  return (await res.json()) as PullMetadata;
}

/** The files a pull request changes, with how (added, modified, removed, renamed). */
export async function readPullFiles(c: RepositoryClient, number: string): Promise<{ filename: string; status: string }[]> {
  const res = await c.call(`/pulls/${number}/files?per_page=100`);
  if (!res.ok) throw new Error(`GitHub refused listing the pull request's files (${res.status})`);
  return (await res.json()) as { filename: string; status: string }[];
}

/** Merges a pull request only if its head is still the commit the gate checked. */
export function mergePull(c: RepositoryClient, number: string, head: string): Promise<Response> {
  return c.call(`/pulls/${number}/merge`, { method: "PUT", body: { sha: head, merge_method: "merge" } });
}

export function productWriter(o: GateAppOptions) {
  const { granted, repositoryClient, botLogin } = gateAppClient(o);

  async function checkGraph(c: RepositoryClient, patch: ProductPatch) {
    const graph = await c.read("graph.md", "main");
    const now = graph === undefined ? null : sha256Hex(graph.text);
    if (now !== patch.baseGraphSha256) {
      throw new GateRefusal(WRITER_REFUSALS.graphMoved, `${patch.repository}'s graph.md is not the one the patch was built on; propose again`);
    }
    return graph;
  }

  async function checkPatch(patch: ProductPatch) {
    const g = await granted();
    if (!g.ok) throw new GateRefusal(g.reason, g.detail);
    const checked = checkProductPatch(patch, { factoryRepository: o.factoryRepository, granted: g.repositories });
    if (!checked.ok) throw new GateRefusal(WRITER_REFUSALS.badPatch, `${checked.reason}: ${checked.detail}`);
    const graphs = patch.files.filter((f) => f.path === "graph.md").length;
    if (graphs !== 1 || patch.files.length !== 2) throw new GateRefusal(WRITER_REFUSALS.badPatch, "a patch is graph.md and one prd/ file");
    return jobsBranch(patch);
  }

  async function apply(patch: ProductPatch): Promise<string> {
    const branch = await checkPatch(patch);
    const c = await repositoryClient(patch.repository);
    const graph = await checkGraph(c, patch);
    const prd = patch.files.find((f) => f.path !== "graph.md")!;
    if (await c.read(prd.path, "main") !== undefined) throw new GateRefusal(WRITER_REFUSALS.prdExists, `${prd.path} already exists in ${patch.repository}`);

    const main = await c.call("/git/ref/heads/main");
    if (!main.ok) throw new Error(`GitHub refused reading main (${main.status})`);
    const sha = ((await main.json()) as { object: { sha: string } }).object.sha;
    const made = await c.call("/git/refs", { method: "POST", body: { ref: `refs/heads/${branch}`, sha } });
    if (!made.ok) throw new Error(`GitHub refused creating ${branch} (${made.status}); a branch left by an earlier attempt is never reused`);

    for (const f of patch.files) {
      const body: Record<string, unknown> = { message: `${patch.title}: ${f.path}`, content: Buffer.from(f.content, "utf8").toString("base64"), branch };
      if (f.path === "graph.md" && graph !== undefined) body.sha = graph.sha;
      const res = await c.call(c.contentsPath(f.path), { method: "PUT", body });
      if (!res.ok) throw new Error(`GitHub refused writing ${f.path} (${res.status})`);
    }
    const pr = await c.call("/pulls", {
      method: "POST",
      body: {
        title: patch.title,
        head: branch,
        base: "main",
        body: `The jobs for the outcome \`${patch.outcome}\` in ${o.factoryRepository}, proposed by the product owner and checked by code (J-102). The gate merges this once every check passes.`,
      },
    });
    if (!pr.ok) throw new Error(`GitHub refused opening the pull request (${pr.status})`);
    const url = ((await pr.json()) as { html_url?: unknown }).html_url;
    if (typeof url !== "string") throw new Error("GitHub's pull request answer had no address");
    return url;
  }

  async function merge(prUrl: string, patch: ProductPatch): Promise<MergeResult> {
    const refused = (reason: WriterRefusal, detail: string): MergeResult => ({ status: "refused", reason, detail });
    const m = PR_URL.exec(prUrl);
    if (!m || !same(m[1]!, patch.repository)) return refused(WRITER_REFUSALS.notTheGatePr, `${prUrl} is not a pull request in ${patch.repository}`);
    let branch: string;
    try {
      branch = await checkPatch(patch);
    } catch (e) {
      if (e instanceof GateRefusal) return refused(e.reason, e.message);
      throw e;
    }
    const c = await repositoryClient(patch.repository);

    const bot = await botLogin();
    const res = await c.call(`/pulls/${m[2]}`);
    if (!res.ok) throw new Error(`GitHub refused reading the pull request (${res.status})`);
    const pr = (await res.json()) as {
      state: string; user: { login: string }; base: { ref: string; repo: { full_name: string } };
      head: { ref: string; sha: string; repo: { full_name: string } | null };
    };
    const not = (detail: string) => refused(WRITER_REFUSALS.notTheGatePr, detail);
    if (pr.state !== "open") return not("the pull request is not open");
    if (pr.user.login !== bot) return not(`opened by ${pr.user.login}, not ${bot}`);
    if (pr.base.ref !== "main") return not(`it targets ${pr.base.ref}, not main`);
    if (pr.head.ref !== branch) return not(`its branch is ${pr.head.ref}, not ${branch}`);
    if (!pr.head.repo || !same(pr.head.repo.full_name, patch.repository)) return not("its branch is not in the product repository");
    const head = pr.head.sha;

    const filesRes = await c.call(`/pulls/${m[2]}/files?per_page=100`);
    if (!filesRes.ok) throw new Error(`GitHub refused listing the pull request's files (${filesRes.status})`);
    const names = ((await filesRes.json()) as { filename: string }[]).map((f) => f.filename).sort();
    const expected = patch.files.map((f) => f.path).sort();
    if (JSON.stringify(names) !== JSON.stringify(expected)) return not(`it changes ${names.join(", ")}, not exactly ${expected.join(", ")}`);
    for (const f of patch.files) {
      const at = await c.read(f.path, head);
      if (at?.text !== f.content) return not(`${f.path} at ${head} is not the patch's`);
    }

    try {
      await checkGraph(c, patch);
    } catch (e) {
      if (e instanceof GateRefusal) return refused(e.reason, e.message);
      throw e;
    }

    const checks = await readCheckRuns((path) => c.call(path), head);
    if (!checks.ok) return { status: "pending", detail: checks.detail };
    const runs = checks.runs;
    const failed = runs.find((r) => r.status === "completed" && !PASSED.has(r.conclusion ?? ""));
    if (failed) return refused(WRITER_REFUSALS.checkFailed, `check ${failed.name} ended ${failed.conclusion}`);
    const running = runs.filter((r) => r.status !== "completed");
    if (running.length > 0) return { status: "pending", detail: `waiting for ${running.map((r) => r.name).join(", ")}` };

    const merged = await c.call(`/pulls/${m[2]}/merge`, { method: "PUT", body: { sha: head, merge_method: "merge" } });
    if (!merged.ok) return refused(WRITER_REFUSALS.mergeRefused, `GitHub refused the merge (${merged.status})`);
    return { status: "merged", sha: ((await merged.json()) as { sha: string }).sha };
  }

  return { granted, apply, merge };
}

/**
 * Reads the check runs at a commit. GitHub's temporary errors (5xx, 429) mean "ask again later": the caller keeps the
 * merge pending and polls again (live run 50516066530 failed on one 500). Any other refusal stops the run.
 */
export async function readCheckRuns(call: (path: string) => Promise<Response>, head: string):
  Promise<{ ok: true; runs: { name: string; status: string; conclusion: string | null; html_url?: string }[] } | { ok: false; detail: string }> {
  const res = await call(`/commits/${head}/check-runs?per_page=100`);
  if (res.status >= 500 || res.status === 429) return { ok: false, detail: `GitHub answered ${res.status} reading the checks; asking again` };
  if (!res.ok) throw new Error(`GitHub refused reading the checks (${res.status})`);
  return { ok: true, runs: ((await res.json()) as { check_runs: { name: string; status: string; conclusion: string | null; html_url?: string }[] }).check_runs };
}
