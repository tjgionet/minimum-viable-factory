// J-211 (ADR-0052 points 1 and 3; kit SPEC section 3, follow-ups from facts, E2): what a project's records show of a fault,
// as follow-up work, by rules written as code. Computed each time from records that are only ever added to, so one cause
// is one follow-up without writing any. The owner accepts or dismisses each (enterprise/follow-ups.json). A new rule
// is the owner's to accept. Tests: tests/J-211.
import { runRole } from "./run-id.ts";
import { createHash } from "node:crypto";
import type { GraphNode, GraphStore, RunRecord } from "./graph-store.ts";
import { REFUSED_ATTEMPT } from "./attempts.ts";
import { randomFailures } from "./random-failures.ts";
import { REGRESSION_FINDING } from "./regressions.ts";
import { variantSearches } from "./variant-searches.ts";

/** The day the owner asked for follow-ups was 2026-12-28; what Pong showed the day before is the first they cover. */
export const FOLLOW_UPS_FROM = "2026-12-27";

export type FollowUpRule = "same-failure" | "run-stopped" | "test-was-wrong" | "no-longer-proven" | "similar-fault" | "fails-at-random";
export interface FollowUp {
  id: string;
  rule: FollowUpRule;
  cause: string;
  title: string;
  /** The records, by ID, or the runs that made it. */
  triggers: string[];
  evidence: { text: string; url?: string; /** The searcher, a model, wrote it (J-229). */ by?: "ai" }[];
  /** The fault it is like, for one a search found (J-212): a follow-up's ID, or a factory job's as src/search/fault.ts makes it. */
  variantOf?: string;
  /** When its cause was first seen. */
  at: string;
}
type Found = Omit<FollowUp, "id">;

const str = (v: unknown): v is string => typeof v === "string" && v !== "";
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const link = (v: unknown) => (str(v) ? { url: v } : {});
const day = (at: string) => at.slice(0, 10);

/** Two attempts at a job in a row that fail the same test, while the job's own tests stay as they were. */
function sameFailure(nodes: readonly GraphNode[]): Found[] {
  const byJob = new Map<string, GraphNode[]>();
  for (const n of nodes) {
    const job = n.payload?.["jobId"];
    if (n.kind === REFUSED_ATTEMPT && str(job) && str(n.payload?.["at"])) byJob.set(job, [...(byJob.get(job) ?? []), n]);
  }
  const out: Found[] = [];
  for (const [job, attempts] of byJob) {
    attempts.sort((a, b) => String(a.payload!["at"]).localeCompare(String(b.payload!["at"])));
    const read = attempts.map((n) => {
      const fact = n.payload!["fact"] as { tests?: unknown; testsSha256?: unknown } | undefined;
      return { n, own: fact?.testsSha256, failed: new Set(list(fact?.tests).filter((t) => str(t?.title)).map((t) => `${t.file}: ${t.title}`)) };
    });
    let streak: typeof read = [];
    const end = () => {
      if (streak.length > 1) {
        const again = streak.map((s, i) => {
          const near = [streak[i - 1], streak[i + 1]].filter((x) => x !== undefined);
          return [...s.failed].filter((t) => near.some((x) => x.failed.has(t)));
        });
        const first = streak[0]!.n;
        out.push({
          rule: "same-failure", cause: `${job} from ${first.id}`, at: String(first.payload!["at"]), triggers: streak.map((s) => s.n.id),
          title: `${job}: ${streak.length} attempts in a row failed the same test`,
          evidence: streak.map((s, i) => ({ text: `${day(String(s.n.payload!["at"]))}, failed again: ${again[i]!.join("; ")}`, ...link(s.n.payload!["pr"]) })),
        });
      }
      streak = [];
    };
    for (const a of read) {
      const last = streak.at(-1);
      if (last !== undefined && !(last.own === a.own && [...a.failed].some((t) => last.failed.has(t)))) end();
      streak.push(a);
    }
    end();
  }
  return out;
}

/** A run that stopped for a reason that is not the agent finishing, or the owner's budget. */
function runStopped(runs: readonly RunRecord[]): Found[] {
  const byCause = new Map<string, RunRecord[]>();
  for (const r of [...runs].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())) {
    if (r.endedBy === "frontier-empty" || r.cap === "budget") continue;
    const role = runRole(r.runId) ?? "run";
    // Numbers and hashes change from run to run; the words are the cause. With no words, nothing says two are the same.
    const words = r.error?.replace(/[0-9a-f]*[0-9][0-9a-f]*/gi, "#") ?? (r.cap === undefined ? r.runId : r.cap);
    const cause = `${role} ${r.endedBy} ${words}`;
    byCause.set(cause, [...(byCause.get(cause) ?? []), r]);
  }
  const how = (r: RunRecord) => (r.endedBy === "cap" ? `reached its limit on ${r.cap ?? "its work"}` : r.endedBy === "no-progress" ? "ended with its work refused" : "failed");
  return [...byCause].map(([cause, rs]) => ({
    rule: "run-stopped" as const, cause, at: rs[0]!.startedAt.toISOString(), triggers: rs.map((r) => r.runId),
    title: `The ${runRole(rs[0]!.runId) ?? "agent"} run ${how(rs[0]!)}${rs.length > 1 ? `, ${rs.length} times` : ""}`,
    evidence: rs.map((r) => ({ text: `${day(r.startedAt.toISOString())}: ${r.error ?? "The record does not say why; the run does."}`, url: r.runId.split("#")[0]! })),
  }));
}

const WRONG: readonly unknown[] = ["own-unproven", "broken-typecheck", "flaky"];
/** A locked test changed because it was wrong: before it proved anything, or as shown broken (ADR-0041). */
function testWasWrong(nodes: readonly GraphNode[]): Found[] {
  return nodes.filter((n) => n.kind === "test-change" && str(n.payload?.["at"])).flatMap((n) =>
    list(n.payload!["rules"]).filter((r) => str(r?.path) && WRONG.includes(r.rule)).map((r) => ({
      rule: "test-was-wrong" as const, cause: `${n.id} ${r.path}`, at: String(n.payload!["at"]), triggers: [n.id],
      title: `A locked test was wrong and had to change: ${r.path}`,
      evidence: [{ text: `${day(String(n.payload!["at"]))}, ${r.rule}: ${String(r.evidence ?? "")}`, ...link(n.payload!["pr"]) }],
    })));
}

/** A commit that left delivered jobs unproven, dated by the failing runs there. One with none cannot be dated, and is kept. */
async function noLongerProven(store: GraphStore, nodes: readonly GraphNode[]): Promise<Found[]> {
  const byCommit = new Map<string, GraphNode[]>();
  for (const n of nodes) {
    const commit = n.payload?.["commit"];
    if (n.kind === REGRESSION_FINDING && str(commit) && str(n.payload?.["job"])) byCommit.set(commit, [...(byCommit.get(commit) ?? []), n]);
  }
  const seen = async (commit: string, ns: readonly GraphNode[]) => {
    const files = [...new Set(ns.flatMap((n) => list(n.payload!["failing"]).filter(str)))];
    const runs = (await Promise.all(files.map((f) => store.listEvidence(f)))).flat().filter((e) => e.commit === commit && !e.passed);
    return runs.map((e) => e.runAt.toISOString()).sort()[0] ?? "";
  };
  return Promise.all([...byCommit].map(async ([commit, ns]) => ({
    rule: "no-longer-proven" as const, cause: commit, at: await seen(commit, ns), triggers: ns.map((n) => n.id),
    title: `No longer proven at ${commit.slice(0, 7)}: ${[...new Set(ns.map((n) => String(n.payload!["job"])))].sort().join(", ")}`,
    evidence: ns.map((n) => ({ text: `${String(n.payload!["job"])}: ${list(n.payload!["failing"]).join(", ")}`, ...link(n.payload!["runLink"]) })),
  })));
}

/** Each place a search kept: the same line found again, by any search, is the same follow-up. */
async function similarFaults(store: GraphStore): Promise<Found[]> {
  const byPlace = new Map<string, Found>();
  for (const s of (await variantSearches(store)).sort((a, b) => a.at.localeCompare(b.at))) {
    for (const m of s.kept) {
      const cause = `${m.repository} ${m.path} ${m.text}`;
      const had = byPlace.get(cause);
      if (had !== undefined) { had.triggers.push(s.id); continue; }
      const commit = s.searched.find((p) => p.repository === m.repository)!.commit;
      byPlace.set(cause, {
        rule: "similar-fault", cause, variantOf: s.fault, at: s.at, triggers: [s.id], title: `Like "${s.title}": ${m.repository} ${m.path}:${m.line}`,
        evidence: [{ text: m.reason, by: "ai" }, { text: `Line ${m.line}: ${m.text}`, url: `https://github.com/${m.repository}/blob/${commit}/${m.path.split("/").map(encodeURIComponent).join("/")}#L${m.line}` }],
      });
    }
  }
  return [...byPlace.values()];
}

/** J-251: a test that both passed and failed on one commit of main, each test once. */
async function failsAtRandom(store: GraphStore): Promise<Found[]> {
  const byTest = new Map<string, Awaited<ReturnType<typeof randomFailures>>>();
  for (const f of await randomFailures(store)) { const k = `${f.file} ${f.title}`; byTest.set(k, [...(byTest.get(k) ?? []), f]); }
  return [...byTest].map(([cause, fs]) => ({
    rule: "fails-at-random" as const, cause, at: fs[0]!.at, triggers: fs.map((f) => f.id), title: `A test fails at random: ${fs[0]!.title || fs[0]!.file}`,
    evidence: fs.map((f) => ({ text: `${day(f.at)}: it passed ${f.passed} times and failed ${f.failed} on main at ${f.commit.slice(0, 7)}, after it refused ${f.job}'s code`, ...link(f.runLink) })),
  }));
}

/** Every follow-up the project's records call for, decided or not, oldest first. */
export async function followUps(store: GraphStore): Promise<FollowUp[]> {
  const nodes = await store.listNodes({ graph: "exploration" });
  return [...sameFailure(nodes), ...runStopped(await store.listRuns()), ...testWasWrong(nodes), ...(await noLongerProven(store, nodes)), ...(await similarFaults(store)), ...(await failsAtRandom(store))]
    .filter((f) => f.at === "" || f.at >= FOLLOW_UPS_FROM)
    .map((f) => ({ id: createHash("sha256").update(JSON.stringify([f.rule, f.cause])).digest("hex").slice(0, 32), ...f }))
    .sort((a, b) => Number(a.at === "") - Number(b.at === "") || a.at.localeCompare(b.at));
}

/** A run that was refused before records said why (J-226): its cause is only the run, and it tells no more than another such run. */
export const saysNothing = (f: Pick<FollowUp, "rule" | "cause">): boolean => f.rule === "run-stopped" && / https:\/\/\S+$/.test(f.cause);

/**
 * J-228: the follow-ups put together by the fault behind them, each list oldest first: what a search found with what it is like,
 * the runs that do not say why, and one job's repeated failures. Each follow-up stays its own record.
 */
export function byFault(all: readonly FollowUp[]): FollowUp[][] {
  const fault = (f: FollowUp): string => {
    if (f.variantOf !== undefined) {
      const like = all.find((x) => x.id === f.variantOf);
      return like === undefined || like === f ? `like ${f.variantOf}` : fault(like);
    }
    return saysNothing(f) ? "says nothing" : f.rule === "same-failure" ? `${f.rule} ${f.cause.split(" ")[0]}` : f.id;
  };
  const groups = new Map<string, FollowUp[]>();
  for (const f of all) { const k = fault(f); groups.set(k, [...(groups.get(k) ?? []), f]); }
  return [...groups.values()];
}
