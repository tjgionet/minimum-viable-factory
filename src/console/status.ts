// The factory's status from its records (PRD-001 J-705; ADR-0021, ADR-0022). A product repository's state/ records
// are replayed into a store, and every answer is computed from them by the factory's own code: job states by the
// proof query (J-201), the frontier by the coordinator's rule (J-104), open escalations, and cost so far from
// the runs' recorded usage (J-501). A job's status field and a worker's reported success are never read: they are
// an agent's account, not evidence. Workflow runs come from GitHub's Actions API. front holds no GitHub credential,
// so the deployed source reads a public repository with plain GETs.
// Tests: tests/J-705.
import type { CheckType, Evidence } from "../store/graph-store.ts";
import { isStateFile, replayState, STATE_FILES, type StateFile } from "../store/records.ts";
import { githubStateReader } from "../store/github-raw.ts";
import type { MemoryGraphStore } from "../store/memory.ts";
import { jobFilePaths, parseProductJobs, prdFiles, productStore } from "../build-job/product-store.ts";
import { provenJobIds } from "../proof/proven.ts";
import { frontierJobs } from "../coordinator/frontier.ts";
import { builtOnUnproven } from "../proof/stale.ts";
import { isEscalated, refusedAttempts, type RefusedAttempt } from "../store/attempts.ts";
import type { EnterpriseMandate } from "../enterprise/mandate-text.ts";
import { measureLines, measuresNow, type ProductMeasures } from "../measure/trust.ts";
import { unpursuedCriteria, type Unpursued } from "../planning/unpursued.ts";

/** Every check type the proof query knows (graph-store.ts), for checking configuration. */
export const CHECK_TYPES: readonly CheckType[] = [
  "unit", "integration", "e2e", "reproduction", "mutation", "static", "type_check", "fuzz", "review", "coverage", "stub_scan", "human",
];

/** One workflow run, as the Actions API reports it. */
export interface ActionsRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  url: string;
  createdAt: string;
  headSha?: string;
}

/** Where the records come from. */
export interface StatusSource {
  /** One state/ file's text, or undefined if there is none. Rejects a name that is not a state file. */
  stateFile(name: string): Promise<string | undefined>;
  actionsRuns(): Promise<ActionsRun[]>;
  /** "graph.md", "prd/<name>.md" or "jobs/J-n.md" on the product's main; undefined if absent. Rejects any other path. */
  productFile?(path: string): Promise<string | undefined>;
  /** Whether the job has tests on the product's main (J-179). */
  hasTests?(job: string): Promise<boolean>;
}

export interface EvidenceStatus {
  test: string;
  checkType: CheckType;
  passed: boolean;
  runAt: string;
  commit?: string;
  runLink?: string;
}

export interface JobStatus {
  id: string;
  title: string;
  proven: boolean;
  frontier: boolean;
  /** The once-proven, now unproven jobs it transitively requires (J-112); empty when none. */
  builtOnUnproven: string[];
  /** The gate's refusals of its implementation since its last delivery or the owner's send-back (J-115). */
  refusedAttempts: RefusedAttempt[];
  /** It has used its re-queues and waits for the owner (J-184). */
  escalated: boolean;
  evidence: EvidenceStatus[];
}

export interface EscalationStatus {
  id: string;
  trigger: string;
  jobId?: string;
  summary: string;
  evidence: string[];
  decision: string;
  openedAt: string;
}

export interface FactoryStatus {
  repository: string;
  computedAt: string;
  requiredChecks: CheckType[];
  jobs: JobStatus[];
  frontier: string[];
  /** The criteria that are not proven and that no job covers (J-186). */
  unpursued: Unpursued[];
  escalations: EscalationStatus[];
  cost: { usd: number; calls: number; tokens: number; runs: number };
  /** How the last 30 days went (J-258). */
  measures: ProductMeasures;
  actions: ActionsRun[];
}

/** The latest run of each check type, by each test; two runs at one time count as failed if either failed. */
function latestRuns(test: string, all: Evidence[]): EvidenceStatus[] {
  const newest = new Map<CheckType, Evidence>();
  for (const ev of all) {
    const seen = newest.get(ev.checkType);
    if (!seen || ev.runAt.getTime() > seen.runAt.getTime() || (ev.runAt.getTime() === seen.runAt.getTime() && !ev.passed)) newest.set(ev.checkType, ev);
  }
  return [...newest.values()]
    .sort((a, b) => a.checkType.localeCompare(b.checkType))
    .map((ev) => ({
      test, checkType: ev.checkType, passed: ev.passed, runAt: ev.runAt.toISOString(),
      ...(ev.commit !== undefined ? { commit: ev.commit } : {}),
      ...(ev.runLink !== undefined ? { runLink: ev.runLink } : {}),
    }));
}

/**
 * J-182: a product's records name jobs that only its graph.md and prd/ hold (ADR-0022), so its jobs are read first, as
 * the gate reads them. Records that hold their own jobs are replayed alone.
 */
export async function productRecords(source: StatusSource, mandates?: readonly EnterpriseMandate[]): Promise<MemoryGraphStore> {
  const files = new Map<StateFile, string | undefined>(await Promise.all(STATE_FILES.map(async (f) => [f, await source.stateFile(f)] as const)));
  const read = (file: StateFile) => files.get(file);
  const holdsJobs = (files.get("nodes.jsonl") ?? "").split("\n").some((l) => /"kind":"job"/.test(l));
  const graph = holdsJobs ? undefined : await source.productFile?.("graph.md");
  if (graph === undefined) return replayState(read);
  const texts = new Map<string, string | undefined>();
  const load = (paths: readonly string[]) => Promise.all(paths.map(async (p) => { texts.set(p, await source.productFile!(p)); }));
  await load(prdFiles(graph));
  await load(jobFilePaths(graph, texts.values()));
  return productStore(parseProductJobs(graph, (p) => texts.get(p)), read, mandates === undefined ? {} : { mandates });
}

export async function statusFromRecords(
  source: StatusSource, o: { repository: string; requiredChecks: readonly CheckType[]; now: Date },
): Promise<FactoryStatus> {
  const [store, actions] = await Promise.all([productRecords(source), source.actionsRuns()]);
  const proven = new Set(await provenJobIds(store, o.requiredChecks, o.now));
  const frontier = await frontierJobs(store, o.requiredChecks, o.now);
  const resting = await builtOnUnproven(store, o.requiredChecks, o.now);

  const jobs: JobStatus[] = [];
  for (const job of (await store.listNodes({ graph: "prd", kind: "job" })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const evidence: EvidenceStatus[] = [];
    for (const e of await store.listEdges({ kind: "proves", dst: job.id })) evidence.push(...latestRuns(e.src, await store.listEvidence(e.src)));
    jobs.push({
      id: job.id, title: job.title ?? "", proven: proven.has(job.id), frontier: frontier.includes(job.id),
      builtOnUnproven: resting.get(job.id) ?? [], refusedAttempts: await refusedAttempts(store, job.id), escalated: await isEscalated(store, job.id), evidence,
    });
  }

  const escalations = (await store.listEscalations())
    .filter((e) => e.resolvedAt === undefined)
    .sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime())
    .map((e) => ({
      id: e.id, trigger: e.trigger, ...(e.jobId !== undefined ? { jobId: e.jobId } : {}),
      summary: e.summary, evidence: [...e.evidence], decision: e.decision, openedAt: e.openedAt.toISOString(),
    }));

  const runs = await store.listRuns();
  const cost = {
    usd: Math.round(runs.reduce((s, r) => s + r.usage.costUsd, 0) * 1e6) / 1e6,
    calls: runs.reduce((s, r) => s + r.usage.calls, 0),
    tokens: runs.reduce((s, r) => s + r.usage.tokens, 0),
    runs: runs.length,
  };

  return {
    repository: o.repository, computedAt: o.now.toISOString(), requiredChecks: [...o.requiredChecks],
    jobs, frontier, unpursued: await unpursuedCriteria(store, o.requiredChecks, o.now), escalations, cost, actions, measures: await measuresNow(store, o.requiredChecks, o.now),
  };
}

const escape = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const GITHUB = /^https:\/\/github\.com\/[^\s"'<>]*$/;
/** A GitHub URL becomes a link; anything else is shown as text. */
const link = (url: string, text: string) =>
  GITHUB.test(url) ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(text)}</a>` : escape(text);

/** The status as a section of the page. Every value is escaped; no styles, no scripts. */
export function renderStatus(s: FactoryStatus): string {
  const jobs = s.jobs.map((j) => {
    const evidence = j.evidence.length === 0 ? "no runs" : j.evidence.map((e) =>
      `${escape(e.test)} ${escape(e.checkType)} ${e.passed ? "passed" : "failed"} ${escape(e.runAt)}` +
      `${e.commit !== undefined ? ` at ${escape(e.commit)}` : ""}${e.runLink !== undefined ? ` (${link(e.runLink, e.runLink)})` : ""}`).join("<br>");
    const resting = j.builtOnUnproven.length > 0 ? j.builtOnUnproven.join(",") : undefined;
    const refusals = j.refusedAttempts.length === 0 ? "" : `<br>${j.escalated ? `Refused ${j.refusedAttempts.length} times; waiting for the owner:` : "Refused:"}<ul>` +
      j.refusedAttempts.map((r) => `<li>${escape(r.at)} ${escape(r.reason)}: ${escape(r.detail)}${r.pr !== undefined ? ` (${link(r.pr, r.pr)})` : ""}</li>`).join("") + "</ul>";
    return `<tr data-job="${escape(j.id)}" data-state="${j.proven ? "proven" : "unproven"}"${resting !== undefined ? ` data-built-on="${escape(resting)}"` : ""}${j.escalated ? ` data-escalated="true"` : ""}>` +
      `<td>${escape(j.id)}</td><td>${escape(j.title)}</td>` +
      `<td><span class="is" data-tone="${j.proven ? "done" : "go"}">${j.proven ? "proven" : "not proven"}</span>${j.frontier ? ", on the frontier" : ""}` +
      `${resting !== undefined ? `, built on unproven work: ${escape(j.builtOnUnproven.join(", "))}` : ""}${refusals}</td><td>${evidence}</td></tr>`;
  }).join("");
  const frontier = s.frontier.map((id) => `<li data-frontier="${escape(id)}">${escape(id)}</li>`).join("");
  const escalations = s.escalations.map((e) =>
    `<li data-escalation="${escape(e.id)}"><p>${escape(e.openedAt)} · ${escape(e.trigger)}${e.jobId !== undefined ? ` · ${escape(e.jobId)}` : ""}</p>` +
    `<p>${escape(e.summary)}</p><ul>${e.evidence.map((x) => `<li>${link(x, x)}</li>`).join("")}</ul>` +
    `<p>Decision asked for: ${escape(e.decision)}</p></li>`).join("");
  const actions = s.actions.map((r) =>
    `<li>${link(r.url, `${r.name} #${r.id}`)} ${escape(r.status)}${r.conclusion !== null ? ` ${escape(r.conclusion)}` : ""} ${escape(r.createdAt)}</li>`).join("");
  return `<section id="status"><h2>The records</h2>` + (s.escalations.length === 0 ? "" : `<h3>Open escalations</h3><ul>${escalations}</ul>`) +
    `<details class="more"><summary>Every job, check, run and cost of ${escape(s.repository)}</summary><p>From the records at ${escape(s.computedAt)}; proven means the proof query says so under ${escape(s.requiredChecks.join(", "))}.</p>` +
    `<h3>Jobs</h3>${s.jobs.length === 0 ? "<p>No jobs.</p>" : `<div class="wide"><table><thead><tr><th>Job</th><th>Title</th><th>State</th><th>Evidence</th></tr></thead><tbody>${jobs}</tbody></table></div>`}` +
    `<h3>Next to build</h3>${s.frontier.length === 0 ? "<p>Empty.</p>" : `<ol>${frontier}</ol>`}` +
    (s.unpursued.length === 0 ? "" : `<h3>Not proven, and no job covers it</h3><ul>${s.unpursued.map((c) => `<li data-unpursued="${escape(c.id)}">${escape(c.id)}: ${escape(c.text)}</li>`).join("")}</ul>`) +
    (s.escalations.length === 0 ? `<h3>Open escalations</h3><p>None.</p>` : "") +
    `<h3>Cost so far</h3><p data-cost-usd="${escape(s.cost.usd)}">USD ${escape(s.cost.usd)} over ${escape(s.cost.runs)} runs: ` +
    `${escape(s.cost.calls)} model calls, ${escape(s.cost.tokens)} tokens.</p>` +
    `<h3>The last 30 days</h3><table><tbody>${measureLines(s.measures).map((m) => `<tr data-measure="${escape(m.id)}"><td>${escape(m.name)}</td><td>${escape(m.value)}</td></tr>`).join("")}</tbody></table>` +
    `<h3>Workflow runs</h3>${s.actions.length === 0 ? "<p>None.</p>" : `<ul>${actions}</ul>`}</details></section>`;
}

/** The section shown when the records cannot be read. */
export function statusUnavailable(): string {
  return `<section id="status"><h2>Status</h2><p>The status is unavailable: the records could not be read. Try again.</p></section>`;
}

const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

const PRODUCT_FILE = /^(?:graph\.md|prd\/[A-Za-z0-9][A-Za-z0-9._-]*\.md|jobs\/J-[0-9]+\.md)$/;

/**
 * A public product repository's records, read without a credential: state/ files from raw.githubusercontent.com,
 * workflow runs from the Actions API.
 */
export function githubStatusSource(o: { fetch: (url: string, init?: any) => Promise<any>; repository: string; ref?: string }): StatusSource {
  if (!REPOSITORY.test(o.repository) || o.repository.split("/").some((p) => p === "." || p === "..")) {
    throw new Error(`status repository must be owner/name, got "${o.repository}"`);
  }
  const state = githubStateReader({ fetch: o.fetch, repository: o.repository, ref: o.ref ?? "HEAD" });
  return {
    async stateFile(name) {
      if (!isStateFile(name)) throw new Error(`not a state file: ${JSON.stringify(name)}`);
      return state(name);
    },
    async productFile(path) {
      if (!PRODUCT_FILE.test(path)) throw new Error(`not a product file: ${JSON.stringify(path)}`);
      const res = await o.fetch(`https://raw.githubusercontent.com/${o.repository}/main/${path}`, { method: "GET" });
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
      return String(await res.text());
    },
    async hasTests(job) {
      if (!/^J-[0-9]{1,6}$/.test(job)) throw new Error(`not a job: ${JSON.stringify(job)}`);
      const res = await o.fetch(`https://api.github.com/repos/${o.repository}/contents/tests/${job}?ref=main`, { method: "GET", headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
      if (res.status === 404) return false;
      if (!res.ok) throw new Error(`GitHub answered ${res.status} for tests/${job}`);
      const listing = await res.json();
      return Array.isArray(listing) && listing.length > 0;
    },
    async actionsRuns() {
      const res = await o.fetch(`https://api.github.com/repos/${o.repository}/actions/runs?per_page=20`, {
        method: "GET", headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
      });
      if (!res.ok) throw new Error(`the Actions API answered ${res.status}`);
      const body = (await res.json()) as { workflow_runs?: unknown };
      const runs = Array.isArray(body?.workflow_runs) ? body.workflow_runs : [];
      const out: ActionsRun[] = [];
      for (const r of runs as Record<string, unknown>[]) {
        if (typeof r?.["html_url"] !== "string" || !GITHUB.test(r["html_url"])) continue;
        out.push({
          id: Number(r["id"]), name: String(r["name"] ?? ""), status: String(r["status"] ?? ""),
          conclusion: typeof r["conclusion"] === "string" ? r["conclusion"] : null,
          url: r["html_url"], createdAt: String(r["created_at"] ?? ""),
          ...(typeof r["head_sha"] === "string" ? { headSha: r["head_sha"] } : {}),
        });
      }
      return out;
    },
  };
}
