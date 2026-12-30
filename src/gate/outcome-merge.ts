// J-703 (part B): the gate merges an approved outcome's pull request without a person (PRD-007, ADR-0014, ADR-0004).
// pusher opens the pull request only after the owner approves the exact file, and commits only those bytes, as the
// console app. So the gate merges a pull request when GitHub itself vouches for it: opened by the console app, on an
// outcome/<draft ID> branch into main from this repository, one commit the app authored and GitHub committed and signed, adding
// one well-formed outcome file (the same checks pusher applies), every check run passed. It never reads a pull
// request's description or title (J-101). Tests: tests/J-703/gate-merge.test.ts.
// J-192: a change to an outcome approved before is on outcome/<draft ID>-v<n>, and adds a file of its own like any other.
// J-180 (ADR-0049): the same for a project/ branch, whose one change adds one new project to the budgets. Tests: tests/J-180.
// J-179 (ADR-0049): and for an answer/ branch, whose one change is one answer in the file the branch names. Tests: tests/J-179.
import { checkDraft, REFUSALS, sha256Hex } from "../console/pusher.ts";
import { mapProblem } from "../outcomes/map.ts";
import { promisesProblem } from "../outcomes/promises.ts";
import { addsOneProject, BUDGETS_PATH } from "../console/project.ts";
import { ANSWER_BRANCH, ANSWER_FILES, isOneAnswer } from "../console/answer.ts";

export const OUTCOME_GATE_REASONS = {
  notConsoleApp: "not_console_app",
  notOutcomeBranch: "not_outcome_branch",
  fromAnotherRepository: "from_another_repository",
  notIntoMain: "not_into_main",
  draft: "draft",
  notOneFile: "not_one_file",
  notAdded: "not_added",
  notOneProject: "not_one_project",
  notOneAnswer: "not_one_answer",
  notOneCommit: "not_one_commit",
  commitNotFromApp: "commit_not_from_app",
  unverified: "unverified",
  noTestCheck: "no_test_check",
  checksPending: "checks_pending",
  checksFailed: "checks_failed",
} as const;
const R = OUTCOME_GATE_REASONS;

const OUTCOME_BRANCH = /^outcome\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:-v(?:[2-9]|[1-9][0-9]{1,2}))?$/;
const PROJECT_BRANCH = /^project\/[0-9a-f]{32}$/;
const PASSED = new Set(["success", "neutral", "skipped"]);
/** The identity GitHub commits and signs as for a file written through its API. */
const GITHUB_COMMITTER = "web-flow";

export interface PullSummary {
  number: number;
  user: { login: string } | null;
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { ref: string };
  draft?: boolean;
}
export interface PullFile { filename: string; status: string }
export interface PullCommit {
  sha: string;
  author: { login: string } | null;
  committer: { login: string } | null;
  commit: { verification?: { verified?: boolean } };
}
export interface CheckRun { name: string; status: string; conclusion: string | null }

export interface OutcomeFacts { pull: PullSummary; files: PullFile[]; commits: PullCommit[]; content: string; checks: CheckRun[] }
export type Decision = { merge: true } | { merge: false; reason: string };

type Kind = { branch: RegExp; status: readonly string[]; content: () => string | undefined };

/** Whether the gate may merge this pull request, from what GitHub reports about it. */
export function decideOutcomePr(f: OutcomeFacts, o: { appLogin: string; repository: string; /** J-239: an outcome needs a settled map. */ mapped?: boolean; /** J-247: and says what it promises. */ promised?: boolean }): Decision {
  return decide(f, o, {
    branch: OUTCOME_BRANCH, status: ["added"],
    // The same checks pusher applied before it committed the file.
    content: () => {
      const checked = checkDraft({ id: f.pull.head.ref, path: f.files[0]!.filename, content: f.content }, sha256Hex(f.content), o.repository);
      if (!checked.ok) return checked.reason;
      if (o.mapped === true && mapProblem(checked.path, checked.content) !== undefined) return REFUSALS.notMapped;
      return o.promised === true && promisesProblem(checked.path, checked.content) !== undefined ? REFUSALS.notPromised : undefined;
    },
  });
}

/** J-180: the same for a new project. before is the budgets file on main, undefined if there is none. */
export function decideProjectPr(f: OutcomeFacts & { before: string | undefined }, o: { appLogin: string; repository: string }): Decision {
  return decide(f, o, {
    branch: PROJECT_BRANCH, status: ["added", "modified"],
    content: () => (f.files[0]!.filename === BUDGETS_PATH && addsOneProject(f.before, f.content, o.repository) ? undefined : R.notOneProject),
  });
}

/** J-179: the same for the owner's answer. owners: who may waive each mandate, from this factory's main. */
export function decideAnswerPr(f: OutcomeFacts & { before: string | undefined }, o: { appLogin: string; repository: string; owners: ReadonlyMap<string, string>; now: Date }): Decision {
  const file = ANSWER_BRANCH.exec(f.pull.head.ref)?.[1] ?? "";
  return decide(f, o, {
    branch: ANSWER_BRANCH, status: ["added", "modified"],
    content: () => (f.files[0]!.filename === ANSWER_FILES[file] && isOneAnswer(file, f.before, f.content, { factoryRepository: o.repository, owners: o.owners, now: o.now }) ? undefined : R.notOneAnswer),
  });
}

function decide(f: OutcomeFacts, o: { appLogin: string; repository: string }, kind: Kind): Decision {
  const p = f.pull;
  if (p.user?.login !== o.appLogin) return { merge: false, reason: R.notConsoleApp };
  if (!kind.branch.test(p.head.ref)) return { merge: false, reason: R.notOutcomeBranch };
  if (p.head.repo?.full_name !== o.repository) return { merge: false, reason: R.fromAnotherRepository };
  if (p.base.ref !== "main") return { merge: false, reason: R.notIntoMain };
  if (p.draft === true) return { merge: false, reason: R.draft };

  if (f.files.length !== 1) return { merge: false, reason: R.notOneFile };
  const file = f.files[0]!;
  if (!kind.status.includes(file.status)) return { merge: false, reason: R.notAdded };

  if (f.commits.length !== 1 || f.commits[0]!.sha !== p.head.sha) return { merge: false, reason: R.notOneCommit };
  const c = f.commits[0]!;
  // pusher writes the file through GitHub's API: the app is the author, and GitHub commits and signs it as web-flow.
  if (c.author?.login !== o.appLogin || c.committer?.login !== GITHUB_COMMITTER) return { merge: false, reason: R.commitNotFromApp };
  if (c.commit.verification?.verified !== true) return { merge: false, reason: R.unverified };

  const wrong = kind.content();
  if (wrong !== undefined) return { merge: false, reason: wrong };

  if (!f.checks.some((r) => r.name === "test")) return { merge: false, reason: R.noTestCheck };
  if (f.checks.some((r) => r.status !== "completed")) return { merge: false, reason: R.checksPending };
  if (f.checks.some((r) => !PASSED.has(String(r.conclusion)))) return { merge: false, reason: R.checksFailed };
  return { merge: true };
}

/** What the gate reads from GitHub, and its one write: merging a pull request at the head it checked. */
export interface GateGitHub {
  openPulls(): Promise<PullSummary[]>;
  files(pull: number): Promise<PullFile[]>;
  commits(pull: number): Promise<PullCommit[]>;
  content(path: string, sha: string): Promise<string>;
  checkRuns(sha: string): Promise<CheckRun[]>;
  merge(pull: number, sha: string): Promise<void>;
}

type Log = (line: string) => void;

/** Merges every open pull request that is an approved outcome, a project the owner started, or an answer the owner gave, with its checks passed. */
export async function gateOutcomes(gh: GateGitHub, o: { appLogin: string; repository: string; mapped?: boolean; promised?: boolean; log: Log; owners?: ReadonlyMap<string, string>; now?: Date }):
  Promise<{ merged: number[]; left: { number: number; reason: string }[] }> {
  const merged: number[] = [];
  const left: { number: number; reason: string }[] = [];
  for (const p of await gh.openPulls()) {
    let decision: Decision;
    if (p.user?.login !== o.appLogin) {
      decision = { merge: false, reason: R.notConsoleApp };
    } else {
      const files = await gh.files(p.number);
      const one = files.length === 1 ? files[0]! : undefined;
      const project = PROJECT_BRANCH.test(p.head.ref), answer = ANSWER_BRANCH.test(p.head.ref);
      const facts: OutcomeFacts = {
        pull: p,
        files,
        commits: await gh.commits(p.number),
        content: one !== undefined && (one.status === "added" || ((project || answer) && one.status === "modified")) ? await gh.content(one.filename, p.head.sha) : "",
        checks: await gh.checkRuns(p.head.sha),
      };
      const before = (project || answer) && one?.status === "modified" ? await gh.content(one.filename, "main") : undefined;
      decision = project ? decideProjectPr({ ...facts, before }, o)
        : answer ? decideAnswerPr({ ...facts, before }, { ...o, owners: o.owners ?? new Map(), now: o.now ?? new Date() })
        : decideOutcomePr(facts, o);
    }
    if (decision.merge) {
      await gh.merge(p.number, p.head.sha);
      merged.push(p.number);
      o.log(JSON.stringify({ fn: "gate", event: "outcome_pr", pr: p.number, outcome: "merged", sha: p.head.sha }));
    } else {
      left.push({ number: p.number, reason: decision.reason });
      o.log(JSON.stringify({ fn: "gate", event: "outcome_pr", pr: p.number, outcome: "left", reason: decision.reason }));
    }
  }
  return { merged, left };
}

/** J-196: looks again while an approved change only waits for its checks, so that the owner starts the gate once. At most ten minutes. */
export async function untilChecked(gate: () => Promise<{ merged: number[]; left: { number: number; reason: string }[] }>, wait: () => Promise<void>, looks = 40): Promise<{ merged: number[]; left: { number: number; reason: string }[] }> {
  const merged: number[] = [];
  for (let n = 1; ; n++) {
    const r = await gate();
    merged.push(...r.merged);
    // One whose checks have not begun has no test check yet.
    if (n >= looks || !r.left.some((l) => l.reason === R.checksPending || l.reason === R.noTestCheck)) return { merged, left: r.left };
    await wait();
  }
}

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>;

/** GitHub's REST API with the workflow's own token. */
export function githubGate(o: { fetch: Fetch; token: string; repository: string }): GateGitHub {
  const api = `https://api.github.com/repos/${o.repository}`;
  const headers = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-gate", authorization: `Bearer ${o.token}` };
  const get = async <T>(url: string): Promise<T> => {
    const res = await o.fetch(url, { headers });
    if (!res.ok) throw new Error(`GitHub refused ${new URL(url).pathname} (${res.status})`);
    return (await res.json()) as T;
  };
  return {
    openPulls: () => get<PullSummary[]>(`${api}/pulls?state=open&base=main&per_page=100`),
    files: (n) => get<PullFile[]>(`${api}/pulls/${n}/files?per_page=10`),
    commits: (n) => get<PullCommit[]>(`${api}/pulls/${n}/commits?per_page=10`),
    async content(path, sha) {
      const r = await get<{ content?: string; encoding?: string }>(`${api}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${sha}`);
      if (r.encoding !== "base64" || typeof r.content !== "string") throw new Error("GitHub returned the file in an unexpected form");
      return Buffer.from(r.content, "base64").toString("utf8");
    },
    async checkRuns(sha) {
      return (await get<{ check_runs: CheckRun[] }>(`${api}/commits/${sha}/check-runs?per_page=100`)).check_runs;
    },
    async merge(n, sha) {
      // Pinned to the head the gate checked: GitHub refuses the merge if the branch moved since.
      const res = await o.fetch(`${api}/pulls/${n}/merge`, { method: "PUT", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ sha, merge_method: "merge" }) });
      if (!res.ok) throw new Error(`GitHub refused the merge of #${n} (${res.status})`);
    },
  };
}
