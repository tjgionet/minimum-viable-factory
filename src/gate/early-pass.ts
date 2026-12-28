// J-122 (ADR-0039): a job's new tests must fail before its code. Before the gate merges a job's implementation, it
// reads the product's `test` check at the commit that first added the job's tests to main (no code of the job there
// yet). If none of the job's test files failed there, the gate merges no code: it refuses the pull request and opens a
// challenge on the job's criteria, "tests pass before code", which keeps the job unproven and off the frontier until the owner
// dismisses it with a reason (earlier jobs already met the criteria) or replaces the tests (ADR-0041).
// Unreadable reports never block a build: the check only refuses on evidence that the tests passed.
import { randomUUID } from "node:crypto";
import type { GraphStore } from "../store/graph-store.ts";
import { addChallenge, challengesRaisedOn } from "../store/challenges.ts";
import { browserResults, unitResults } from "./main-reports.ts";
import { readCheckRuns } from "./product-writer.ts";

export const EARLY_PASS_CHALLENGE = "tests-pass-before-code";
const TEST_FILE = /\.(test|spec)\.ts$/;

export type EarlyPass =
  | { status: "detected"; commit: string; runLink: string; files: string[] }
  | { status: "pending"; detail: string }
  | { status: "clear"; detail: string };

type Call = (path: string) => Promise<Response>;
type ReadReports = (runLink: string, artifact: "test-report") => Promise<{ ok: true; files: { "unit.txt"?: string; "playwright.json"?: string } } | { ok: false; detail: string }>;

/**
 * Whether the job's tests passed at the commit that first added them to main, or the first after it that CI ran. J-218:
 * tests that were changed since, before any code of the job, are judged where they were changed: once they failed, they
 * detect the missing work.
 */
export async function earlyPassCheck(o: { call: Call; job: string; readReports: ReadReports; /** J-219: where the job's tests are, when they are not on main yet. */ heldAt?: string }): Promise<EarlyPass> {
  if (o.heldAt !== undefined) {
    const checks = await readCheckRuns(o.call, o.heldAt);
    if (!checks.ok) return { status: "pending", detail: checks.detail };
    const at = await judge(o, o.heldAt, checks.runs.find((r) => r.name === "test"));
    return at.status === "clear" ? { status: "clear", detail: at.detail } : at;
  }
  const commitsRes = await o.call(`/commits?path=${encodeURIComponent(`tests/${o.job}`)}&sha=main&per_page=100`);
  if (!commitsRes.ok) return { status: "pending", detail: `GitHub refused listing the commits of tests/${o.job} (${commitsRes.status})` };
  const commits = (await commitsRes.json()) as { sha: string }[];
  if (!Array.isArray(commits) || commits.length === 0) return { status: "clear", detail: `no commit on main added tests/${o.job}` };
  // J-200: a job's files are committed one at a time and CI runs at the last, so the oldest commit that has a test check.
  const oldest = commits[commits.length - 1]!.sha;
  let first: Extract<EarlyPass, { status: "detected" }> | undefined;
  for (const { sha } of [...commits].reverse()) {
    // A later commit GitHub does not answer for counts as having no check yet: the merge waits, and is asked again.
    let missing = false;
    const call: Call = async (path) => { const res = await o.call(path); missing ||= res.status === 404; return res; };
    const checks = await readCheckRuns(call, sha).catch((e: Error) => {
      if (sha === oldest) throw e;
      return { ok: false as const, detail: e.message };
    });
    // One that GitHub does not know says nothing about tests already seen to pass.
    if (missing && first !== undefined) continue;
    if (!checks.ok) return { status: "pending", detail: checks.detail };
    const run = checks.runs.find((r) => r.name === "test");
    if (run === undefined) continue;
    const at = await judge(o, sha, run);
    if (first === undefined && at.status !== "detected") return at;
    if (at.status === "pending" || (at.status === "clear" && at.failed === true)) return { status: at.status, detail: at.detail };
    if (at.status === "detected") first ??= at;
  }
  return first ?? await judge(o, oldest, undefined);
}

type Judged = Extract<EarlyPass, { status: "detected" | "pending" }> | { status: "clear"; detail: string; /** One of the job's test files failed there. */ failed?: true };

/** The job's tests at one commit. */
async function judge(o: { call: Call; job: string; readReports: ReadReports }, commit: string, run: { status: string; conclusion: string | null } | undefined): Promise<Judged> {
  const treeRes = await o.call(`/git/trees/${commit}?recursive=1`);
  if (!treeRes.ok) return { status: "pending", detail: `GitHub refused reading the files at ${commit} (${treeRes.status})` };
  const tree = (await treeRes.json()) as { tree: { path: string; type: string }[] };
  const files = tree.tree.filter((e) => e.type === "blob" && e.path.startsWith(`tests/${o.job}/`) && TEST_FILE.test(e.path)).map((e) => e.path).sort();
  if (files.length === 0) return { status: "clear", detail: `no test file of ${o.job} at ${commit}` };

  if (run === undefined || run.status !== "completed") return { status: "pending", detail: `waiting for test at ${commit.slice(0, 7)}, where ${o.job}'s tests were added` };
  const runLink = (run as { html_url?: string }).html_url ?? "";
  if (run.conclusion === "success") return { status: "detected", commit, runLink, files };

  const reports = runLink ? await o.readReports(runLink, "test-report") : { ok: false as const, detail: "no run link" };
  if (!reports.ok) return { status: "clear", detail: `the reports at ${commit.slice(0, 7)} could not be read (${reports.detail}); not blocking` };
  const unit = unitResults(reports.files["unit.txt"] ?? "");
  const browser = browserResults(reports.files["playwright.json"] ?? "");
  const failed = files.filter((f) => (f.endsWith(".spec.ts") ? browser : unit).get(f) !== true);
  if (failed.length > 0) return { status: "clear", detail: `${failed[0]} failed at ${commit.slice(0, 7)}, before the code`, failed: true };
  return { status: "detected", commit, runLink, files };
}

/** Opens the "tests pass before code" challenge on a job (an open challenge keeps it unproven and off the frontier). */
export async function recordEarlyPass(store: GraphStore, e: { job: string; commit: string; runLink: string; files: readonly string[]; pr?: string; at: Date }): Promise<string> {
  const already = (await challengesRaisedOn(store, e.job)).find((n) => n.payload?.["challenge"] === EARLY_PASS_CHALLENGE);
  if (already) return already.id;
  const id = randomUUID();
  await store.addNode({
    id, graph: "exploration", kind: "finding", title: `${e.job}: its tests passed before its code`,
    payload: {
      challenge: EARLY_PASS_CHALLENGE, jobId: e.job,
      missing: `${e.job}'s tests passed at ${e.commit.slice(0, 7)}, where they were added, before any of its code: ${e.files.join(", ")}`,
      why: "Either the tests check what the product already does, and prove nothing, or earlier jobs already met the criteria. The owner decides (ADR-0039): dismiss with a reason to accept, or add tests that fail (ADR-0041).",
      commit: e.commit, runLink: e.runLink, files: [...e.files], ...(e.pr ? { pr: e.pr } : {}), at: e.at.toISOString(),
    },
  });
  await addChallenge(store, id, e.job);
  return id;
}
