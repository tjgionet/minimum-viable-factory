// J-219: a GitHub with real commits, branches and merges for one product repository, for the gate that merges whole jobs.
// Built on J-106's fake, which holds the app, the tokens, the records branch and git's objects. Locked once merged (ADR-0005).
import { appOptions, API, BASE, BOT, BRANCH, github, GRAPH, line, PRD, PRD_PATH, PRODUCT, TEST_CHECK, TYPECHECK_CHECK, type CheckRun } from "../J-106/records-fake.ts";
export { BASE, BRANCH, PRODUCT };

export const J1_FILE = "tests/J-1/scaffold.test.ts";
export const TESTS_TEXT = "import { test } from 'node:test';\ntest('it runs [J-1#1]', () => {});\ntest('it has its files [J-1#2]', () => {});\n";
export const PASSES: CheckRun[] = [TEST_CHECK(), TYPECHECK_CHECK()];
export const FAILS: CheckRun[] = [TEST_CHECK({ conclusion: "failure" }), TYPECHECK_CHECK()];

type Files = Record<string, string>;
export function product(main: Files = {}) {
  const g = github({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD, "src/app.ts": "one\ntwo\n", ...main }, pulls: {}, checks: {} });
  const refs = g.world.refs;
  // What a commit holds, by its own SHA: J-106's fake keeps trees to itself, so they are kept again here.
  const files = new Map<string, Files>([[BASE, { ...g.world.main }]]);
  const parents = new Map<string, string[]>([[BASE, []]]);
  const messages = new Map<string, string>();
  let n = 0;
  const id = () => (++n).toString(16).padStart(40, "c");
  const commit = (f: Files, from: string[], message = "") => { const c = id(); files.set(c, { ...f }); parents.set(c, from); messages.set(c, message); return c; };
  const ancestors = (c: string): Set<string> => new Set([c, ...(parents.get(c) ?? []).flatMap((p) => [...ancestors(p)])]);
  const pulls: { number: number; state: string; merged: boolean; head: string; base: string; sha?: string; comments: string[] }[] = [];
  const base = (a: string, b: string) => [...ancestors(a)].find((c) => ancestors(b).has(c))!;
  const mergedFiles = (ours: string, theirs: string): Files | undefined => {
    const b = files.get(base(ours, theirs))!, x = files.get(ours)!, y = files.get(theirs)!, out: Files = {};
    for (const p of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (x[p] !== y[p] && x[p] !== b[p] && y[p] !== b[p]) return undefined;
      const v = x[p] === b[p] ? y[p] : x[p];
      if (v !== undefined) out[p] = v;
    }
    return out;
  };
  /** Another job reaches main. */
  const moveMain = (change: Files) => { refs["main"] = commit({ ...files.get(refs["main"]!)!, ...change }, [refs["main"]!]); return refs["main"]!; };
  const checks: Record<string, CheckRun[]> = {};
  const merges: { number: number; onto: string; head: string }[] = [];
  /** Runs once, just before the next request whose path matches. */
  const before: { path: RegExp; run: () => void }[] = [];

  const fetch = async (url: string, init: any = {}): Promise<Response> => {
    const u = new URL(url), method = (init.method ?? "GET").toUpperCase(), body = init.body ? JSON.parse(init.body) : undefined;
    const rest = u.pathname.startsWith(`/repos/${PRODUCT}`) ? decodeURIComponent(u.pathname.slice(`/repos/${PRODUCT}`.length)) : "";
    const json = (status: number, v: unknown) => new Response(status === 204 ? null : JSON.stringify(v), { status });
    const hook = before.findIndex((b) => b.path.test(`${method} ${rest}`));
    if (hook >= 0) before.splice(hook, 1)[0]!.run();
    const at = (ref: string) => files.get(refs[ref] ?? ref);
    let m: RegExpExecArray | null;
    if (url.startsWith(API) && rest !== "" && !/state|factory-state/.test(rest + u.search)) {
      if ((m = /^\/git\/commits\/([0-9a-f]{40})$/.exec(rest)) && files.has(m[1]!)) return json(200, { tree: { sha: m[1] }, parents: parents.get(m[1]!)!.map((sha) => ({ sha })), message: messages.get(m[1]!) });
      if (rest === "/git/commits" && files.has(body.tree)) return json(201, { sha: commit(files.get(body.tree)!, body.parents, body.message) });
      if (rest === "/git/refs" && files.has(body.sha)) {
        const name = body.ref.replace("refs/heads/", "");
        if (refs[name] !== undefined) return json(422, {});
        refs[name] = body.sha; return json(201, {});
      }
      if (method === "DELETE" && (m = /^\/git\/refs\/heads\/(.+)$/.exec(rest))) { delete refs[m[1]!]; return json(204, {}); }
      if ((m = /^\/git\/trees\/([0-9a-f]{40})$/.exec(rest)) && files.has(m[1]!)) return json(200, { tree: Object.keys(files.get(m[1]!)!).map((path) => ({ path, type: "blob" })) });
      if ((m = /^\/contents\/(.+)$/.exec(rest))) {
        const path = m[1]!;
        if (method === "PUT") { refs[body.branch] = commit({ ...at(body.branch)!, [path]: Buffer.from(body.content, "base64").toString("utf8") }, [refs[body.branch]!]); return json(200, {}); }
        const f = at(u.searchParams.get("ref") ?? "main") ?? {};
        if (f[path] !== undefined) return json(200, { path, sha: "b", encoding: "base64", content: Buffer.from(f[path]!).toString("base64") });
        const inside = Object.keys(f).filter((k) => k.startsWith(`${path}/`));
        return inside.length > 0 ? json(200, inside.map((k) => ({ path: k, type: "file" }))) : json(404, {});
      }
      if ((m = /^\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(rest))) {
        const [a, b] = [m[1]!, m[2]!];
        return json(200, { status: a === b ? "identical" : ancestors(b).has(a) ? "ahead" : ancestors(a).has(b) ? "behind" : "diverged" });
      }
      if (rest === "/merges") {
        const ours = refs[body.base]!, theirs = refs[body.head] ?? body.head;
        if (ancestors(ours).has(theirs)) return json(204, {});
        const f = mergedFiles(ours, theirs);
        if (f === undefined) return json(409, {});
        refs[body.base] = commit(f, [ours, theirs]);
        return json(201, { sha: refs[body.base] });
      }
      if (rest === "/pulls" && method === "POST") {
        pulls.push({ number: pulls.length + 1, state: "open", merged: false, head: body.head, base: body.base, comments: [] });
        return json(201, { html_url: `https://github.com/${PRODUCT}/pull/${pulls.length}` });
      }
      if ((m = /^\/(?:pulls|issues)\/(\d+)(\/\w+)?$/.exec(rest))) {
        const p = pulls[Number(m[1]) - 1]!, head = refs[p.head]!;
        if (m[2] === undefined && method === "PATCH") { p.state = body.state; return json(200, {}); }
        if (m[2] === undefined) return json(200, { number: p.number, state: p.state, merged: p.merged, merge_commit_sha: p.sha ?? null, merged_by: p.merged ? { login: BOT } : null, user: { login: BOT }, base: { ref: p.base }, head: { ref: p.head, sha: head, repo: { full_name: PRODUCT } } });
        if (m[2] === "/comments") { p.comments.push(body.body); return json(201, {}); }
        if (m[2] === "/files") {
          const from = files.get(p.merged ? parents.get(p.sha!)![0]! : base(refs["main"]!, head))!, to = files.get(head)!;
          return json(200, Object.keys(to).filter((k) => to[k] !== from[k]).map((filename) => ({ filename, status: from[filename] === undefined ? "added" : "modified" })));
        }
        if (m[2] === "/merge") {
          if (body.sha !== head) return json(409, {});
          const f = mergedFiles(refs["main"]!, head);
          if (f === undefined) return json(405, {});
          merges.push({ number: p.number, onto: refs["main"]!, head });
          p.sha = refs["main"] = commit(f, [refs["main"]!, head]);
          p.merged = true; p.state = "closed";
          return json(200, { sha: p.sha });
        }
      }
      if ((m = /^\/commits\/([0-9a-f]{40})\/check-runs$/.exec(rest))) return json(200, { check_runs: checks[m[1]!] ?? [] });
    }
    return g.fetch(url, init);
  };
  const tip = (n: number) => refs[pulls[n - 1]!.head]!;
  const on = (ref: string) => files.get(refs[ref] ?? ref)!;
  const record = (...ops: unknown[]) => { const old = g.recordsFiles() ?? {}; g.commitRecords({ ...old, "state/nodes.jsonl": (old["state/nodes.jsonl"] ?? "") + ops.map(line).join("") }); };
  return { g, app: { ...appOptions(g), fetch: fetch as any }, refs, pulls, checks, merges, before, moveMain, commit, tip, on, record, records: () => g.recordsFiles() };
}
