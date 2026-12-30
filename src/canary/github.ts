// J-256: a GitHub in memory for the canary: one product repository with real commits, branches and pull requests, and checks
// that run the files of a commit for real. The canary puts the gate that merges jobs on it, unchanged, so nothing here
// decides anything: it holds what it is given, and says what the tests said. It is reached through fetch alone, and an
// address it does not know is an error.
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

type Files = Record<string, string>;
export interface Check { name: string; status: "completed"; conclusion: "success" | "failure"; html_url: string; completed_at: string }
const API = "https://api.github.com";
const CHECK_LIMIT_MS = 60_000;
const sha = (s: string) => createHash("sha1").update(s).digest("hex");

/** `say` is what a check's result is told as: the canary's own test makes it lie, to see that the canary then fails. */
export function canaryGitHub(o: { repository: string; main: Files; link: string; now: () => Date; say?: (passed: boolean) => boolean }) {
  const trees = new Map<string, Files>(), commits = new Map<string, { tree: string; parents: string[]; message: string }>();
  const refs: Record<string, string> = {}, ran = new Map<string, { checks: Check[]; report: string }>();
  const pulls: { head: string; base: string; state: string; merged: string | null }[] = [];
  const addTree = (files: Files) => { const id = sha(`tree ${JSON.stringify(Object.entries(files).sort())}`); trees.set(id, { ...files }); return id; };
  const addCommit = (tree: string, parents: string[], message: string) => { const id = sha(`commit ${commits.size} ${tree} ${parents.join()}`); commits.set(id, { tree, parents, message }); return id; };
  const filesAt = (ref: string): Files | undefined => { const c = commits.get(refs[ref] ?? ref); return c && trees.get(c.tree); };
  const above = (c: string): Set<string> => new Set([c, ...(commits.get(c)?.parents ?? []).flatMap((p) => [...above(p)])]);
  refs["main"] = addCommit(addTree(o.main), [], "main");

  /** The checks of one commit, run once: its unit tests, each file by itself, and whether its TypeScript can be read. */
  const checksOf = (commit: string) => {
    const seen = ran.get(commit);
    if (seen) return seen;
    const files = filesAt(commit)!, dir = mkdtempSync(join(tmpdir(), "canary-"));
    try {
      for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); }
      // Inside a test run, node would give its own test context to the tests started here.
      const { NODE_TEST_CONTEXT: _outer, ...env } = process.env;
      void _outer;
      const tests = Object.keys(files).filter((p) => p.endsWith(".test.ts")).map((path) =>
        ({ path, passed: spawnSync(process.execPath, ["--test", path], { cwd: dir, env, stdio: "ignore", timeout: CHECK_LIMIT_MS }).status === 0 }));
      const reads = Object.entries(files).filter(([p]) => p.endsWith(".ts")).every(([, t]) => { try { stripTypeScriptTypes(t); return true; } catch { return false; } });
      const check = (name: string, passed: boolean): Check =>
        ({ name, status: "completed", conclusion: (o.say ?? ((p) => p))(passed) ? "success" : "failure", html_url: `${o.link}#${commit.slice(0, 7)}-${name}`, completed_at: o.now().toISOString() });
      const result = { checks: [check("test", tests.length > 0 && tests.every((t) => t.passed)), check("typecheck", reads)], report: tests.map((t) => `${t.passed ? "pass" : "fail"} ${t.path}`).join("\n") };
      ran.set(commit, result);
      return result;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status });
  const answer = (method: string, path: string, query: URLSearchParams, body: any): Response | undefined => {
    if (path === "/app") return json(200, { slug: "canary" });
    if (path === "/app/installations") return json(200, [{ id: 1, repository_selection: "selected" }]);
    if (path === "/app/installations/1/access_tokens") return json(201, { token: "canary" });
    if (path === "/installation/repositories") return json(200, { repositories: [{ full_name: o.repository }] });
    const repo = `/repos/${o.repository}`;
    if (!path.startsWith(repo)) return undefined;
    const rest = path.slice(repo.length);
    let m: RegExpExecArray | null;
    if (rest === "/installation") return json(200, { id: 1 });
    if ((m = /^\/git\/ref\/heads\/(.+)$/.exec(rest))) return refs[m[1]!] === undefined ? json(404, {}) : json(200, { object: { sha: refs[m[1]!] } });
    if (method === "POST" && rest === "/git/refs") {
      const name = String(body.ref).replace("refs/heads/", "");
      if (refs[name] !== undefined || !commits.has(body.sha)) return json(422, {});
      refs[name] = body.sha;
      return json(201, {});
    }
    if ((m = /^\/git\/refs\/heads\/(.+)$/.exec(rest)) && method === "DELETE") { delete refs[m[1]!]; return json(204, {}); }
    if (m && method === "PATCH") {
      if (body.force !== false || !above(body.sha).has(refs[m[1]!]!)) return json(422, {});
      refs[m[1]!] = body.sha;
      return json(200, {});
    }
    if (method === "POST" && rest === "/git/trees") return json(201, { sha: addTree({ ...(body.base_tree ? trees.get(body.base_tree) : {}), ...Object.fromEntries(body.tree.map((e: { path: string; content: string }) => [e.path, e.content])) }) });
    if (method === "POST" && rest === "/git/commits") return json(201, { sha: addCommit(body.tree, body.parents, body.message) });
    if ((m = /^\/git\/commits\/([0-9a-f]{40})$/.exec(rest))) { const c = commits.get(m[1]!); return c ? json(200, { tree: { sha: c.tree }, parents: c.parents.map((p) => ({ sha: p })), message: c.message }) : json(404, {}); }
    if ((m = /^\/git\/trees\/([0-9a-f]{40})$/.exec(rest))) {
      const files = trees.get(m[1]!) ?? filesAt(m[1]!);
      return files ? json(200, { tree: Object.entries(files).map(([p, text]) => ({ path: p, type: "blob", sha: sha(`blob ${text}`) })) }) : json(404, {});
    }
    if ((m = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(rest))) {
      const text = [...trees.values()].flatMap((f) => Object.values(f)).find((t) => sha(`blob ${t}`) === m![1]);
      return text === undefined ? json(404, {}) : json(200, { encoding: "base64", content: Buffer.from(text).toString("base64") });
    }
    if ((m = /^\/contents\/(.+)$/.exec(rest))) {
      const file = m[1]!;
      if (method === "PUT") { refs[body.branch] = addCommit(addTree({ ...filesAt(body.branch)!, [file]: Buffer.from(body.content, "base64").toString("utf8") }), [refs[body.branch]!], body.message); return json(200, {}); }
      const files = filesAt(query.get("ref") ?? "main") ?? {};
      if (files[file] !== undefined) return json(200, { sha: sha(`blob ${files[file]}`), encoding: "base64", content: Buffer.from(files[file]!).toString("base64") });
      const inside = Object.keys(files).filter((k) => k.startsWith(`${file}/`));
      return inside.length > 0 ? json(200, inside.map((k) => ({ path: k, type: "file" }))) : json(404, {});
    }
    if ((m = /^\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(rest))) {
      const [a, b] = [m[1]!, m[2]!];
      return json(200, { status: a === b ? "identical" : above(b).has(a) ? "ahead" : above(a).has(b) ? "behind" : "diverged" });
    }
    if ((m = /^\/commits\/([0-9a-f]{40})\/check-runs$/.exec(rest))) return json(200, { check_runs: checksOf(m[1]!).checks });
    // No pull request's title or body is kept, so none can be read.
    const [area, number, part] = rest.slice(1).split("/");
    if (method === "POST" && area === "pulls") { pulls.push({ head: body.head, base: body.base, state: "open", merged: null }); return json(201, { html_url: `https://github.com/${o.repository}/pull/${pulls.length}` }); }
    if (area === "pulls") {
      const p = pulls[Number(number) - 1]!, head = refs[p.head]!, bot = { login: "canary[bot]" };
      if (part === undefined) return json(200, { state: p.state, user: bot, base: { ref: p.base }, head: { ref: p.head, sha: head, repo: { full_name: o.repository } }, merged: p.merged !== null, merge_commit_sha: p.merged, merged_by: p.merged === null ? null : bot });
      if (part === "files") {
        // Nothing else reaches the canary's main, so a pull request changes what its head has and its base has not.
        const from = filesAt(p.merged === null ? "main" : commits.get(p.merged)!.parents[0]!)!, to = filesAt(head)!;
        return json(200, Object.keys(to).filter((k) => to[k] !== from[k]).map((filename) => ({ filename, status: from[filename] === undefined ? "added" : "modified" })));
      }
      if (part !== "merge" || method !== "PUT" || body.sha !== head || p.state !== "open" || !above(head).has(refs["main"]!)) return json(409, {});
      p.merged = refs["main"] = addCommit(commits.get(head)!.tree, [refs["main"]!, head], "merge");
      p.state = "closed";
      return json(200, { sha: p.merged });
    }
    return undefined;
  };

  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const fetch = async (url: string, init: { method?: string; body?: string } = {}): Promise<Response> => {
    const u = new URL(url), method = (init.method ?? "GET").toUpperCase(), path = decodeURIComponent(u.pathname);
    const res = u.origin === API ? answer(method, path, u.searchParams, init.body ? JSON.parse(init.body) : undefined) : undefined;
    if (res === undefined) throw new Error(`the canary's GitHub does not know ${method} ${path}`);
    return res;
  };
  return { fetch, privateKey: privateKey.export({ type: "pkcs1", format: "pem" }).toString(), main: () => refs["main"]!, headOf: (pull: string) => refs[pulls[Number(pull) - 1]!.head]!, checksOf };
}
