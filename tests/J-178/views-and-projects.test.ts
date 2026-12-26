// J-178 (ADR-0021, ADR-0022, ADR-0049): the console has a view for the outcome owner and one for the factory manager,
// for any project. The owner, 2026-12-26: "a toggle at the top for the outcome owner or the factory manager", and both
// "see a drop-down of current projects".
//
// src/console/front.ts: FrontDeps gains an optional projects; without it every route is as it was.
//   projects?: { list(): Promise<string[]>; open(repository): { status: StatusSource; results: ResultSource };
//                budgets(): Promise<BudgetApproval[]> }   (src/run/budget.ts)
//   With it, GET / takes ?view=manager (anything else is the outcome owner's view) and ?project=<owner/name>; GET /status
//   and GET /results take ?project. No project named: deps.status.repository if it is listed, else the first listed. A
//   project that is not listed: 404, and nothing of it is read. If the list cannot be read, the page still loads with
//   deps.status.repository, says the list is unavailable, and logs { reason: "projects_failed" } without the error's text.
//   The page: <nav id="views"> with two links, data-view="owner" and data-view="manager", the current one marked
//   aria-current="page", each keeping the project; <select id="project"> with an option per project.
//     owner:   the Run button, the chat, the draft, the status and the results of the chosen project.
//     manager: <section id="spending">, for every project an element with data-project, data-budget-usd, data-spent-usd and
//       data-left-usd for this month (UTC); data-budget-usd="none" without a budget; data-unavailable="true" when its
//       records cannot be read, which does not hide the others.
//   POST /chat takes project, which must be listed: 400 without one, 404 for another. A
//   draft that names another repository is not saved, and a conversation stays with its project (409).
// src/console/projects.ts: githubProjects({ fetch, factoryRepository }) -> { list, budgets }: the repositories the
//   factory's outcomes name and those with a budget, once each, read from its public main without a credential.
// Deployed: only when front's environment has EVERY_PROJECT="1", which infra's front.status.everyProject sets.
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { factoryConsole } from "../../infra/stacks/factory-console.ts";
import { frontApp } from "../../src/console/front.ts";
import { githubProjects } from "../../src/console/projects.ts";
import { COOKIE_NAME, issueSession } from "../../src/console/session.ts";
import { FileGraphStore } from "../../src/store/file.ts";
import { dirSource, fixtureState, REPO, REQ, T0 } from "../J-705/fixture.ts";

const KEY = "k".repeat(16) + "0123456789abcdefghijklmnopqrstuv";
const OWNER_ID = 14298783;
const FACTORY = "tjgionet/minimum-viable-factory";
const OTHER = "acme/game";
const BROKEN = "acme/broken";
const DRAFT_ID = "3f2b8c1e-9a4d-4e2f-8b6a-1c2d3e4f5a6b";
const approval = (product: string, monthlyUsd: number) => ({ product, monthlyUsd, from: "2026-12", approvedBy: "owner", reason: "r", on: "2026-12-01" });

async function otherState(): Promise<string> {
  const dir = join(mkdtempSync(join(tmpdir(), "j178-")), "state");
  const s = await FileGraphStore.open(dir);
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "Shuffle the cards" });
  return dir;
}

async function world(o: { turns?: any[][]; listFails?: boolean; listed?: string[] } = {}) {
  const lines: string[] = [];
  const opened: string[] = [];
  const inputs: any[] = [];
  const rows = new Map<string, any>();
  const dirs: Record<string, string> = { [REPO]: await fixtureState(), [OTHER]: await otherState() };
  const noResults = { productFile: async () => undefined, outcomeFile: async () => undefined, mergedPulls: async () => [], releases: async () => [] };
  const open = (repository: string) => {
    opened.push(repository);
    if (dirs[repository] === undefined) return { status: { stateFile: async () => { throw new Error("secret detail"); }, actionsRuns: async () => { throw new Error("secret detail"); } }, results: noResults };
    return { status: dirSource(dirs[repository]!).source, results: noResults };
  };
  const deps: any = {
    config: { ownerId: OWNER_ID, clientId: "Iv1.fixtureclient", repository: FACTORY, modelId: "m" },
    secrets: async () => ({ signingKey: KEY, clientSecret: "fixture-client-secret-0123456789" }),
    drafts: { async get(id: string) { const d = rows.get(id); return d === undefined ? undefined : structuredClone(d); }, async put(d: any) { rows.set(d.id, structuredClone(d)); } },
    states: { async consume() { return true; } },
    model: (input: any) => { inputs.push(structuredClone(input)); const t = (o.turns ?? [])[inputs.length - 1] ?? [{ messageStop: { stopReason: "end_turn" } }]; return (async function* () { yield* t; })(); },
    github: () => { throw new Error("GitHub is not called"); },
    now: () => T0, newId: () => DRAFT_ID, log: (l: string) => void lines.push(l),
    status: { source: dirSource(dirs[REPO]!).source, repository: REPO, requiredChecks: REQ },
    results: { source: noResults },
    projects: {
      list: async () => { if (o.listFails) throw new Error("secret detail"); return o.listed ?? [OTHER, REPO, BROKEN]; },
      open, budgets: async () => [approval(REPO, 10)],
    },
  };
  const handle = frontApp(deps);
  const call = async (method: string, path: string, query: Record<string, string> = {}, body?: unknown) => {
    let head: any;
    const chunks: string[] = [];
    await handle({
      version: "2.0", rawPath: path, rawQueryString: new URLSearchParams(query).toString(), queryStringParameters: query,
      cookies: [`${COOKIE_NAME}=${issueSession(KEY, OWNER_ID, T0)}`], headers: { "content-type": "application/json" }, isBase64Encoded: false,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), requestContext: { http: { method, path } },
    }, (h: any) => { head = h; return { write: (c: string) => void chunks.push(c), end: () => {} }; });
    return { status: head.statusCode as number, headers: head.headers as Record<string, string>, body: chunks.join("") };
  };
  return { call, lines, opened, inputs, rows };
}

const tag = (html: string, pattern: RegExp) => { const m = html.match(pattern); assert.ok(m, `${pattern} is on the page`); return m![0]; };
const attr = (t: string, name: string) => t.match(new RegExp(`${name}="([^"]*)"`))?.[1];
const jobs = (html: string) => [...html.matchAll(/data-job="([^"]+)"/g)].map((m) => m[1]);

test("each view shows its own sections, and both show the toggle and the projects", async () => {
  const w = await world();
  const owner = (await w.call("GET", "/")).body;
  const manager = (await w.call("GET", "/", { view: "manager" })).body;
  for (const [html, current] of [[owner, "owner"], [manager, "manager"]] as const) {
    tag(html, /<nav id="views"/);
    for (const v of ["owner", "manager"]) {
      assert.equal(attr(tag(html, new RegExp(`<a [^>]*data-view="${v}"[^>]*>`)), "aria-current"), v === current ? "page" : undefined, `${current}: ${v}`);
    }
    const select = html.slice(html.indexOf('<select id="project"'), html.indexOf("</select>"));
    assert.deepEqual([...select.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]).sort(), [BROKEN, OTHER, REPO].sort());
  }
  for (const own of ['<form id="chat"', 'id="draft"', 'id="status"', 'id="results"', 'class="run"']) {
    assert.ok(owner.includes(own), `the outcome owner has ${own}`);
    assert.ok(!manager.includes(own), `the factory manager does not have ${own}`);
  }
  assert.ok(manager.includes('<section id="spending"') && !owner.includes('id="spending"'));
});

test("the page shows only the chosen project, and the choice is kept when the view changes", async () => {
  const w = await world();
  assert.equal(jobs((await w.call("GET", "/")).body).length, 6, "the configured project is the default");
  const r = await w.call("GET", "/", { project: OTHER });
  assert.deepEqual(jobs(r.body), ["J-1"]);
  assert.ok(r.body.includes("Shuffle the cards") && !r.body.includes("Parse input"));
  assert.match(tag(r.body, new RegExp(`<option value="${OTHER}"[^>]*>`)), /selected/);
  const to = new URL(attr(tag(r.body, /<a [^>]*data-view="manager"[^>]*>/), "href")!.replaceAll("&amp;", "&").replaceAll("&#38;", "&"), "https://console.example/");
  assert.deepEqual([to.origin, to.searchParams.get("view"), to.searchParams.get("project")], ["https://console.example", "manager", OTHER]);
  assert.equal(JSON.parse((await w.call("GET", "/status", { project: OTHER })).body).repository, OTHER);
  assert.equal(JSON.parse((await w.call("GET", "/results", { project: OTHER })).body).repository, OTHER);
  // The page still allows one script, its own, and no form to be sent anywhere.
  const csp = r.headers["content-security-policy"]!;
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /form-action 'none'/);
  assert.equal((r.body.match(/<script\b/g) ?? []).length, 1);
});

test("a project that is not listed is not found, and nothing of it is read", async () => {
  const w = await world();
  for (const path of ["/", "/status", "/results"]) for (const project of ["evil/repo", "../..", "<script>"]) {
    const r = await w.call("GET", path, { project });
    assert.equal(r.status, 404, `${path} ${project}`);
    assert.ok(!r.body.includes("<script>"));
  }
  assert.deepEqual(w.opened, []);
});

test("the factory manager sees every project's month, and one that cannot be read does not hide the others", async () => {
  const w = await world();
  const html = (await w.call("GET", "/", { view: "manager" })).body;
  const row = (p: string) => tag(html, new RegExp(`<[a-z]+ [^>]*data-project="${p}"[^>]*>`));
  assert.deepEqual(["data-budget-usd", "data-spent-usd", "data-left-usd"].map((a) => attr(row(REPO), a)), ["10.00", "1.75", "8.25"]);
  assert.deepEqual(["data-budget-usd", "data-spent-usd"].map((a) => attr(row(OTHER), a)), ["none", "0.00"]);
  assert.equal(attr(row(BROKEN), "data-unavailable"), "true");
  assert.ok(html.includes("2026-12"));
  assert.ok(!html.includes("secret detail") && !w.lines.some((l) => l.includes("secret detail")));
});

test("when the list of projects cannot be read, the configured one is still shown", async () => {
  const w = await world({ listFails: true });
  const r = await w.call("GET", "/");
  assert.equal(r.status, 200);
  assert.equal(jobs(r.body).length, 6);
  assert.match(r.body, /list of projects is unavailable/i);
  assert.ok(w.lines.some((l) => JSON.parse(l).reason === "projects_failed"));
  assert.ok(!r.body.includes("secret detail") && !w.lines.some((l) => l.includes("secret detail")));
});

test("a conversation is about one listed project, and its draft names that project's repository", async () => {
  const draft = (repository: string) => [
    { contentBlockStart: { contentBlockIndex: 0, start: { toolUse: { toolUseId: "t1", name: "write_draft" } } } },
    { contentBlockDelta: { contentBlockIndex: 0, delta: { toolUse: { input: JSON.stringify({ path: "outcomes/cards.md", content: `# Cards\n\nPersonas: a player\nRepository: ${repository}\n\nA game.\n\n## Done when\n- A card can be drawn.\n` }) } } } },
    { messageStop: { stopReason: "tool_use" } },
  ];
  const done = [{ messageStop: { stopReason: "end_turn" } }];
  const w = await world({ turns: [draft("someone/else"), draft(OTHER), done] });
  assert.equal((await w.call("POST", "/chat", {}, { text: "A card game" })).status, 400);
  assert.equal((await w.call("POST", "/chat", {}, { text: "A card game", project: "evil/repo" })).status, 404);
  assert.equal(w.inputs.length, 0, "a refused message calls no model");
  assert.equal((await w.call("POST", "/chat", {}, { text: "A card game", project: OTHER })).status, 200);
  const answers = (i: number) => w.inputs[i].messages.at(-1).content.flatMap((c: any) => c.toolResult ? [c.toolResult.status] : []);
  assert.deepEqual([answers(1), answers(2)], [["error"], ["success"]]);
  assert.match(w.rows.get(DRAFT_ID).content, /^Repository: acme\/game$/m);
  const before = w.inputs.length;
  assert.equal((await w.call("POST", "/chat", {}, { text: "More", draftId: DRAFT_ID, project: REPO })).status, 409);
  assert.equal(w.inputs.length, before);
});

test("the projects are those the factory's outcomes name and those with a budget, read without a credential", async () => {
  const requests: { url: string; init: any }[] = [];
  const answer = (status: number, body: string) => ({ ok: status < 300, status, text: async () => body, json: async () => JSON.parse(body) });
  const files: Record<string, string> = {
    "outcomes/a.md": "# A\n\nRepository: acme/widget\n", "outcomes/b.md": "# B\n\nRepository: Acme/Widget\n", "outcomes/0001-example.md": "# No repository\n",
    "enterprise/budgets.json": JSON.stringify([approval(OTHER, 10)]),
  };
  let budgets = true;
  const fetch = async (url: string, init: any = {}) => {
    requests.push({ url, init });
    if (new URL(url).pathname === `/repos/${FACTORY}/contents/outcomes`) return answer(200, JSON.stringify(Object.keys(files).filter((f) => f.startsWith("outcomes/")).map((path) => ({ type: "file", path, name: path.slice(9) }))));
    const raw = `https://raw.githubusercontent.com/${FACTORY}/main/`;
    const path = url.startsWith(raw) ? url.slice(raw.length) : "";
    if (path === "enterprise/budgets.json" && !budgets) return answer(404, "");
    return files[path] === undefined ? answer(500, "") : answer(200, files[path]!);
  };
  const p = githubProjects({ fetch: fetch as any, factoryRepository: FACTORY });
  assert.deepEqual((await p.list()).map((r) => r.toLowerCase()).sort(), [OTHER, "acme/widget"]);
  assert.deepEqual(await p.budgets(), [approval(OTHER, 10)]);
  for (const r of requests) {
    assert.ok(["api.github.com", "raw.githubusercontent.com"].includes(new URL(r.url).host));
    assert.ok(!Object.keys(r.init.headers ?? {}).some((h) => h.toLowerCase() === "authorization"));
  }
  budgets = false;
  const none = githubProjects({ fetch: fetch as any, factoryRepository: FACTORY });
  assert.deepEqual(await none.budgets(), []);
  assert.deepEqual((await none.list()).length, 1);
  delete files["outcomes/a.md"];
  await assert.rejects(githubProjects({ fetch: (async () => answer(500, "")) as any, factoryRepository: FACTORY }).list());
});

test("the deployed console shows every project only when it is set up to", () => {
  const MODEL = "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6";
  const env = (everyProject?: boolean) => factoryConsole({
    region: "us-east-1", accountId: "123456789012", modelIds: [MODEL], frontReservedConcurrency: 2,
    front: { ownerId: OWNER_ID, clientId: "Iv1.fixtureclient", repository: FACTORY, chatModelId: MODEL, status: { repository: REPO, requiredChecks: ["unit"], ...(everyProject === undefined ? {} : { everyProject }) } },
  } as any).Resources.FrontFunction!.Properties.Environment.Variables as Record<string, string>;
  assert.equal(env(true)["EVERY_PROJECT"], "1");
  assert.equal(env()["EVERY_PROJECT"], undefined);
});
