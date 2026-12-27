// J-703 (part A): pusher's GitHub access through the console's GitHub App (ADR-0014, ADR-0021 point 4, H3).
// A short-lived app JWT, signed with the app's private key, gets an installation token limited to the one factory
// repository and to contents and pull requests. With it, pusher makes only the calls that open an outcome's pull
// request, a new project's (J-180) or an answer's (J-179): it writes only to outcome/, project/ and answer/ branches and has no merge call. Tests: tests/J-703/github-write.test.ts.
import { createSign } from "node:crypto";
import type { GitHubProjectWrite } from "./pusher.ts";
import { BUDGETS_PATH } from "./project.ts";
import { ANSWER_BRANCH, ANSWER_FILES } from "./answer.ts";

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>;

const API = "https://api.github.com";
const HEADERS = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-pusher" };
// outcome/<draft ID>: lowercase letters, digits and hyphens only, so no "..", no slash, and never main.
const OUTCOME_BRANCH = /^outcome\/[0-9a-z][0-9a-z-]{0,62}$/;
const PROJECT_BRANCH = /^project\/[0-9a-f]{32}$/;

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

export function appJwt(appId: number, privateKey: string, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000) - 60; // GitHub allows for clock drift this way
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iat, exp: iat + 540, iss: String(appId) }));
  const signature = createSign("RSA-SHA256").update(`${header}.${payload}`).sign(privateKey);
  return `${header}.${payload}.${b64url(signature)}`;
}

function failure(what: string, status: number): Error {
  return new Error(`GitHub refused ${what} (${status})`);
}

function ownBranch(branch: string): string {
  if (!OUTCOME_BRANCH.test(branch) && !PROJECT_BRANCH.test(branch) && !ANSWER_BRANCH.test(branch)) throw new Error(`pusher writes only to outcome/, project/ and answer/ branches, not "${branch}"`);
  return branch;
}

export function githubAppClient(o: { fetch: Fetch; appId: number; privateKey: string; repository: string; now: () => Date }): GitHubProjectWrite {
  const [owner, name] = o.repository.split("/") as [string, string];
  const repo = `${API}/repos/${owner}/${name}`;

  // A new token for each client: it lasts an hour and is limited to this repository and these two permissions.
  let token: Promise<string> | undefined;
  const installationToken = () => (token ??= (async () => {
    const jwt = appJwt(o.appId, o.privateKey, o.now());
    const inst = await o.fetch(`${repo}/installation`, { headers: { ...HEADERS, authorization: `Bearer ${jwt}` } });
    if (!inst.ok) throw failure("the installation lookup", inst.status);
    const { id } = (await inst.json()) as { id?: unknown };
    if (typeof id !== "number") throw new Error("GitHub's installation answer had no ID");
    const res = await o.fetch(`${API}/app/installations/${id}/access_tokens`, {
      method: "POST",
      headers: { ...HEADERS, authorization: `Bearer ${jwt}`, "content-type": "application/json" },
      body: JSON.stringify({ repositories: [name], permissions: { contents: "write", pull_requests: "write" } }),
    });
    if (!res.ok) throw failure("the installation token", res.status);
    const { token: t } = (await res.json()) as { token?: unknown };
    if (typeof t !== "string" || t === "") throw new Error("GitHub's token answer had no token");
    return t;
  })().catch((e) => { token = undefined; throw e; }));

  const call = async (url: string, o2: { method?: "GET" | "POST" | "PUT"; body?: unknown } = {}) => {
    const init: { method: string; headers: Record<string, string>; body?: string } = {
      method: o2.method ?? "GET", headers: { ...HEADERS, authorization: `Bearer ${await installationToken()}` },
    };
    if (o2.body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(o2.body); }
    return o.fetch(url, init);
  };
  const contents = (path: string) => `${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;

  return {
    async mainSha() {
      const res = await call(`${repo}/git/ref/heads/main`);
      if (!res.ok) throw failure("reading main", res.status);
      const sha = ((await res.json()) as { object?: { sha?: unknown } }).object?.sha;
      if (typeof sha !== "string") throw new Error("GitHub's answer for main had no SHA");
      return sha;
    },
    async fileExists(path) {
      const res = await call(`${contents(path)}?ref=main`);
      if (res.status === 404) return false;
      if (!res.ok) throw failure("checking the file", res.status);
      return true;
    },
    async createBranch(branch, sha) {
      const res = await call(`${repo}/git/refs`, { method: "POST", body: { ref: `refs/heads/${ownBranch(branch)}`, sha } });
      if (res.status === 422) { const e = new Error(`branch ${branch} already exists`); e.name = "BranchExists"; throw e; }
      if (!res.ok) throw failure("creating the branch", res.status);
    },
    async readMain(path) {
      const res = await call(`${contents(path)}?ref=main`);
      if (res.status === 404) return undefined;
      if (!res.ok) throw failure("reading the file", res.status);
      const f = (await res.json()) as { sha?: unknown; content?: unknown; encoding?: unknown };
      if (typeof f.sha !== "string" || typeof f.content !== "string" || f.encoding !== "base64") throw new Error("GitHub returned the file in an unexpected form");
      return { sha: f.sha, text: Buffer.from(f.content, "base64").toString("utf8") };
    },
    async openBranches() {
      // Branches, not pull requests, whose text is never read (J-101). One that holds nothing main lacks is merged.
      const names = (await Promise.all(["answer", "project"].map(async (kind) => {
        const res = await call(`${repo}/git/matching-refs/heads/${kind}/`);
        if (!res.ok) throw failure("listing the branches", res.status);
        return ((await res.json()) as { ref?: unknown }[]).map((r) => String(r.ref).replace(/^refs\/heads\//, "")).filter((b) => ANSWER_BRANCH.test(b) || PROJECT_BRANCH.test(b));
      }))).flat();
      const ahead = await Promise.all(names.map(async (b) => {
        const res = await call(`${repo}/compare/main...${encodeURIComponent(b)}`);
        if (!res.ok) throw failure("comparing a branch with main", res.status);
        return Number(((await res.json()) as { ahead_by?: unknown }).ahead_by) !== 0;
      }));
      return names.filter((_, i) => ahead[i]);
    },
    async putFile(branch, path, content, message, replaces) {
      // A project's branch changes the budgets and nothing else, an answer's only the file it names, and an outcome's none of the owner's files.
      const answers = ANSWER_BRANCH.exec(branch)?.[1];
      const own = PROJECT_BRANCH.test(branch) ? BUDGETS_PATH : answers === undefined ? undefined : ANSWER_FILES[answers];
      if (own === undefined ? path.startsWith("enterprise/") : path !== own) throw new Error(`pusher does not write ${path} on "${branch}"`);
      const res = await call(contents(path), { method: "PUT", body: { message, content: Buffer.from(content, "utf8").toString("base64"), branch: ownBranch(branch), ...(replaces === undefined ? {} : { sha: replaces }) } });
      if (!res.ok) throw failure("writing the file", res.status);
    },
    async openPr(head, title, body) {
      const res = await call(`${repo}/pulls`, { method: "POST", body: { title, head: ownBranch(head), base: "main", body } });
      if (!res.ok) throw failure("opening the pull request", res.status);
      const url = ((await res.json()) as { html_url?: unknown }).html_url;
      if (typeof url !== "string") throw new Error("GitHub's pull request answer had no address");
      return url;
    },
  };
}
