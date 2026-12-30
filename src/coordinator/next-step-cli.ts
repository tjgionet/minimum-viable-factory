// node src/coordinator/next-step-cli.ts   (ROUND and PRODUCT, both empty for the look that decides which projects have anything to do)
// J-193 (ADR-0053): chooses a project's next step, and hands it on as the step outputs step, outcome and, to build, jobs; step
// is empty when there is none. J-220 (ADR-0054): the look hands on every project that has one, and each goes on by itself. It calls no model and writes nothing.
// It starts nothing for a project that the owner stopped, whose month is used up, or whose step has just left everything as
// it was. A step with nothing to do says done=yes, and the run starts no later group of steps (J-227). Once main has moved on, this run ends, and the next one goes on from there.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { FOLLOW_UPS_PATH, parseFollowUps } from "../console/answer.ts";
import { jobFilePaths, parseProductJobs, prdFiles, productStore } from "../build-job/product-jobs.ts";
import { firstCallUsd } from "../build-job/build-job.ts";
import { outcomeRepository } from "../outcomes/repository.ts";
import { readRunArtifact } from "../reviewer/screenshots.ts";
import { BUDGETS_FILE } from "../run/budget-check.ts";
import { BudgetReached, readBudgets, startWithinBudget } from "../run/budget.ts";
import { tableSpentUsd } from "../run/month-meter.ts";
import { isStopped, parseRunsDecisions, RUNS_PATH, type RunsDecision } from "../run/runs-control.ts";
import { runRole } from "../store/run-id.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { MemoryGraphStore } from "../store/memory.ts";
import { testedAs } from "../gate/same-tree.ts";
import { jobsToBuild, nextStep } from "./next-step.ts";

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (v === undefined || v.trim() === "") throw new Error(`${name} is not set`);
  return v.trim();
};
const factory = need("GITHUB_REPOSITORY"), token = need("RECORDS_READ_TOKEN"), round = env["ROUND"] ?? "", only = env["PRODUCT"]?.trim() ?? "";
if ((round === "") !== (only === "")) throw new Error("a step is of one project, and the look is of all");
const lines: string[] = [];
const say = (text: string) => { console.log(text); lines.push(`- ${text}`); };
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const api = async (path: string): Promise<any> => {
  const res = await fetch(`https://api.github.com/repos/${path}`, { headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory", authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path.split("?")[0]}`);
  return res.json();
};
/** A file at a commit, so what is read is never an older copy. */
const fileAt = async (repository: string, sha: string, path: string): Promise<string | undefined> => {
  const res = await fetch(`https://raw.githubusercontent.com/${repository}/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${repository}'s ${path}`);
  return res.text();
};
const ARTIFACT = "factory-step";
interface Chosen { step: string; tried: string[] }
const finish = (c: Chosen, o: { outcome?: string; jobs?: string[] } = {}): never => {
  if (round !== "") {
    mkdirSync(ARTIFACT, { recursive: true });
    writeFileSync(`${ARTIFACT}/step.json`, JSON.stringify(c));
  }
  if (env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], `step=${c.step}\noutcome=${o.outcome ?? ""}\njobs=${JSON.stringify(o.jobs ?? [])}\n${c.step === "" && round !== "" ? "done=yes\n" : ""}`);
  if (env["GITHUB_STEP_SUMMARY"]) appendFileSync(env["GITHUB_STEP_SUMMARY"], `### The factory's next step\n\n${lines.join("\n")}\n`);
  process.exit(0);
};

// What the earlier steps of this run were, from the last one's artifact.
let before: Chosen = { step: "first", tried: [] };
if (round !== "") {
  const run = need("GITHUB_RUN_ID");
  // This project's steps: ".<project>.<step>". A step whose choice failed left none, so the one before it is asked for.
  const [, project, step] = /^\.([0-9]+)\.([0-9]+)$/.exec(round) ?? [];
  if (project === undefined) throw new Error("ROUND is not a project's step");
  let named: { name: string } | undefined;
  for (let n = Number(step) - 1; n > 0 && named === undefined; n--) {
    named = ((await api(`${factory}/actions/runs/${run}/artifacts?name=factory-step.${project}.${n}&per_page=1`)).artifacts as { name: string }[])[0];
  }
  if (named !== undefined) {
    const a = await readRunArtifact({ fetch: globalThis.fetch as any, runLink: `https://github.com/${factory}/actions/runs/${run}`, artifact: named.name, names: ["step.json"], token });
    if (!a.ok) throw new Error(`the last step could not be read: ${a.detail}`);
    before = JSON.parse(a.files["step.json"]!) as Chosen;
  }
}
if (before.step === "") { say("An earlier step found nothing more to do."); finish(before); }

git("fetch", "--quiet", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main");
if (git("diff", "--name-only", "HEAD", "origin/main", "--", "src", "enterprise", "outcomes", ".github").trim() !== "") {
  say("The factory's main has changed since this run began. The next run goes on from there.");
  finish({ step: "", tried: before.tried });
}

// The owner's stop counts from when it is given: from the console's branch, before the gate merges it. Only the console's
// app and the owner can write a branch here.
const stops: RunsDecision[][] = existsSync(RUNS_PATH) ? [parseRunsDecisions(readFileSync(RUNS_PATH, "utf8"))] : [];
for (const row of git("ls-remote", "origin", "refs/heads/answer/runs-*").split("\n").filter((l) => l !== "")) {
  const [sha, ref] = row.split("\t") as [string, string];
  git("fetch", "--quiet", "--no-tags", "origin", ref);
  if (spawnSync("git", ["merge-base", "--is-ancestor", sha, "origin/main"]).status !== 0) stops.push(parseRunsDecisions(git("show", `${sha}:${RUNS_PATH}`)));
}

const outcomes = git("log", "--reverse", "--diff-filter=A", "--format=", "--name-only", "--", "outcomes").split("\n")
  .filter((f, i, all) => /^outcomes\/[a-z0-9][a-z0-9-]{0,99}\.md$/.test(f) && all.indexOf(f) === i && existsSync(f))
  .map((file) => ({ file, repository: outcomeRepository(readFileSync(file, "utf8"))?.toLowerCase() }));
const budgets = readBudgets(BUDGETS_FILE);
const decided = existsSync(FOLLOW_UPS_PATH) ? parseFollowUps(readFileSync(FOLLOW_UPS_PATH, "utf8")) : [];

const waiting: string[] = [];
for (const product of new Map(budgets.map((b) => [b.product.toLowerCase(), b.product])).values()) {
  if (only !== "" && product.toLowerCase() !== only.toLowerCase()) continue;
  if (stops.some((s) => isStopped(s, product))) { say(`${product}: the owner stopped its runs.`); continue; }
  try {
    const main = await settled(product, only === "");
    const now = new Date();
    const snap = await readRecords(githubApiCall(globalThis.fetch as any, product, token));
    const read = (path: string) => (main === undefined ? Promise.resolve(undefined) : fileAt(product, main, path));
    const graph = await read("graph.md");
    const texts = new Map<string, string | undefined>();
    let tests = new Set<string>();
    if (graph !== undefined) {
      for (const p of prdFiles(graph)) texts.set(p, await read(p));
      for (const p of jobFilePaths(graph, texts.values())) texts.set(p, await read(p));
      const tree = await api(`${product}/git/trees/${main}?recursive=1`);
      if (tree.truncated) throw new Error("its files are too many to list");
      tests = new Set((tree.tree as { path: string }[]).map((f) => /^tests\/(J-[0-9]+)\/./.exec(f.path)?.[1]).filter((j) => j !== undefined));
    }
    const store = graph === undefined ? new MemoryGraphStore() : await productStore(parseProductJobs(graph, (p) => texts.get(p)), (f) => snap.texts.get(f));
    const runs = await store.listRuns();
    const month = now.toISOString().slice(0, 7);
    const { left } = startWithinBudget({ product, budgets, runs, tableUsd: tableSpentUsd({ env, product, month }), now });
    const latest = runs.filter((r) => runRole(r.runId) !== "operator" && r.startedAt.toISOString().startsWith(month)).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime()).at(-1);
    if (latest?.cap === "budget" && left < (latest.needsUsd ?? 0)) { say(`${product}: $${left.toFixed(2)} is left this month, less than its next call may cost.`); continue; }

    const state = {
      product, graph, prd: (p: string) => texts.get(p), store, tested: async (j: string) => tests.has(j), decided, now, promised: true,
      outcomes: outcomes.filter((o) => o.repository === product.toLowerCase()).map((o) => o.file),
      approved: (file: string) => ({ text: readFileSync(file, "utf8"), at: new Date(git("log", "-1", "--format=%cI", "--", file).trim()).toISOString() }),
    };
    const next = await nextStep(state);
    if ("none" in next) { say(`${product}: ${next.none}.`); continue; }
    const key = createHash("sha256").update(JSON.stringify([product, next, main, snap.head])).digest("hex");
    if (before.tried.includes(key)) { say(`${product}: ${next.step} was just run and changed nothing. The next run tries again.`); continue; }
    const jobs = next.step === "build" ? await jobsToBuild(state, { leftUsd: left, firstCallUsd: firstCallUsd(need("FACTORY_MODEL_ID")) }) : [];
    say(`${product}: ${[next.step, next.outcome, jobs.join(", ")].filter((x) => x).join(" ")}, with $${left.toFixed(2)} left this month.`);
    if (only === "") { waiting.push(product); continue; }
    finish({ step: next.step, tried: [...before.tried, key] }, { jobs, ...(next.outcome === undefined ? {} : { outcome: next.outcome }) });
  } catch (e) {
    if (e instanceof BudgetReached) say(`${e.message}.`);
    else say(`${product}: could not be read, so nothing is started for it: ${(e as Error).message}`);
  }
}
if (only === "" && env["GITHUB_OUTPUT"]) appendFileSync(env["GITHUB_OUTPUT"], `projects=${JSON.stringify(waiting.map((product, i) => ({ product, n: i + 1 })))}\n`);
finish({ step: "", tried: before.tried });

/** The project's main, once its checks have ended: a job is not built on a main that is still being tested. The look does not wait: each project does. */
async function settled(product: string, look: boolean): Promise<string | undefined> {
  for (let i = 0; ; i++) {
    const res = await fetch(`https://api.github.com/repos/${product}/commits/main`, { headers: { accept: "application/vnd.github+json", "user-agent": "factory", authorization: `Bearer ${token}` } });
    if (res.status === 404 || res.status === 409 || res.status === 422) return undefined;
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for its main`);
    const sha = ((await res.json()) as { sha: string }).sha;
    if (look) return sha;
    const runs = (await api(`${product}/commits/${sha}/check-runs?per_page=100`)).check_runs as { status: string }[];
    if (runs.every((r) => r.status === "completed")) return sha;
    // J-217: or once it is known to hold exactly what a pull request's checks passed on.
    if (await testedAs(async (path) => { const answer = await api(`${product}${path}`); return { ok: true, json: async () => answer }; }, sha) !== undefined) return sha;
    if (i >= 40) throw new Error("the checks on its main have not ended");
    await new Promise((r) => setTimeout(r, 15_000));
  }
}
