// The result of an outcome, presented once every one of its jobs is proven (PRD-001 J-706; ADR-0021, ADR-0022).
// Built on the J-705 status: a job is proven only when the proof query (J-201) says so there, never because the
// product's graph.md Status column says so. Front holds no GitHub credential, so the deployed source reads public
// repositories with plain GETs. Tests: tests/J-706.
//
// Rules, each from the records rather than an agent's account:
// - The outcomes are the rows of the product graph.md's Outcomes table, grouped by their Factory outcome cell; an
//   outcome's jobs are the "### <job> <title>" sections of the PRD files its rows link to.
// - An outcome is delivered when its file in this repository's outcomes/ reads, names the product repository on its
//   "Repository:" line, and has jobs, every one proven. Otherwise the page lists its unproven jobs and no result.
// - Merged changes: the merged pull requests whose head or merge commit is a commit a job's passing runs ran on; a
//   commit no pull request matches is linked as a commit.
// - The release: the first published release at or after the outcome's last change (the last merge, or for a job
//   with no matched pull request, its passing runs).
// - The preview: an outcome describes a web app exactly when it has a "Preview: https://..." line; that is the link.
import { by } from "./now.ts";
import type { FactoryStatus } from "./status.ts";
import { parseOutcome } from "../outcomes/parse.ts";
import { jobFilePaths } from "../build-job/product-store.ts";

export interface MergedPull { number: number; title: string; url: string; headSha: string; mergeCommitSha: string | null; mergedAt: string }
export interface Release { tag: string; name: string; url: string; publishedAt: string }

/** Where a result's inputs come from. */
export interface ResultSource {
  /** "graph.md" or "prd/<name>.md" in the product repository; undefined if absent. Rejects any other path. */
  productFile(path: string): Promise<string | undefined>;
  /** "outcomes/<name>.md" in the factory repository; undefined if absent. Rejects any other path. */
  outcomeFile(path: string): Promise<string | undefined>;
  mergedPulls(): Promise<MergedPull[]>;
  /** Published releases: no drafts or prereleases. */
  releases(): Promise<Release[]>;
}

export type Reason = "no_jobs" | "jobs_unproven" | "outcome_missing" | "other_repository";

export interface Change { job: string; pulls: { number: number; title: string; url: string; mergedAt: string }[]; commits: string[] }

export interface OutcomeResult {
  outcome: string;
  title: string;
  prds: string[];
  jobs: { id: string; title: string; proven: boolean }[];
  unproven: string[];
  delivered: boolean;
  reason: Reason | null;
  result: { summary: string[]; changes: Change[]; release: Release | null; preview: string | null } | null;
}

export interface Results { repository: string; outcomes: OutcomeResult[] }

const PRD_PATH = /^prd\/[A-Za-z0-9._-]+\.md$/;
const JOB_PATH = /^jobs\/J-\d{1,6}\.md$/;
const OUTCOME_PATH = /^outcomes\/[A-Za-z0-9._-]+\.md$/;
const isPrdPath = (p: unknown): p is string => typeof p === "string" && PRD_PATH.test(p) && !p.includes("..");
const isOutcomePath = (p: unknown): p is string => typeof p === "string" && OUTCOME_PATH.test(p) && !p.includes("..");

/** The rows of graph.md's Outcomes table: PRD id and file, the outcome's title, and its factory outcome file. */
function outcomeRows(graph: string): { prd: string; prdFile: string | null; title: string; outcome: string }[] {
  const rows: { prd: string; prdFile: string | null; title: string; outcome: string }[] = [];
  let inTable = false;
  for (const line of graph.split(/\r?\n/)) {
    if (/^##\s/.test(line)) { inTable = /^##\s+Outcomes\s*$/i.test(line); continue; }
    if (!inTable || !line.trim().startsWith("|")) continue;
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    if (cells.length < 3 || /^:?-+:?$/.test(cells[0]!) || cells[0] === "ID") continue;
    const id = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(cells[0]!);
    const outcome = cells[2]!.replace(/^`(.*)`$/, "$1").trim();
    if (!isOutcomePath(outcome)) continue;
    rows.push({ prd: id ? id[1]! : cells[0]!, prdFile: id && isPrdPath(id[2]) ? id[2]! : null, title: cells[1]!, outcome });
  }
  return rows;
}

/** The "### <job> <title>" sections of a PRD file. */
function prdJobs(prd: string): { id: string; title: string }[] {
  const jobs: { id: string; title: string }[] = [];
  for (const line of prd.split(/\r?\n/)) {
    const m = /^###\s+([A-Za-z][A-Za-z0-9]*-\d+)\s+(.*\S)\s*$/.exec(line);
    if (m) jobs.push({ id: m[1]!, title: m[2]! });
  }
  return jobs;
}

/**
 * J-182: a product whose PRD lists criteria keeps its jobs in jobs/<J-n>.md (J-146). A job is a PRD's when it pursues one
 * of its criteria. In graph.md's order.
 */
function pursuingJobs(prdId: string, jobTexts: readonly string[]): { id: string; title: string }[] {
  return jobTexts.filter((t) => (/^Pursues:(.*)$/m.exec(t)?.[1] ?? "").split(",").some((c) => c.trim().startsWith(`${prdId}-C`))).flatMap(prdJobs);
}

/** An https URL with no user name or password, or null. */
function previewOf(text: string): string | null {
  const line = text.split(/\r?\n/).find((l) => /^Preview:/i.test(l));
  if (line === undefined) return null;
  const value = line.replace(/^Preview:/i, "").trim();
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.hostname === "") return null;
    return value;
  } catch {
    return null;
  }
}

const repositoryOf = (text: string): string | undefined =>
  text.split(/\r?\n/).find((l) => /^Repository:/i.test(l))?.replace(/^Repository:/i, "").trim();

/** Each outcome of the product, delivered or not, from the product's graph and the status's proof. */
export async function outcomeResults(source: ResultSource, status: FactoryStatus): Promise<Results> {
  const graph = await source.productFile("graph.md");
  const groups = new Map<string, { title: string; prds: string[]; files: string[] }>();
  for (const row of graph === undefined ? [] : outcomeRows(graph)) {
    const g = groups.get(row.outcome) ?? { title: row.title, prds: [], files: [] };
    g.prds.push(row.prd);
    if (row.prdFile !== null) g.files.push(row.prdFile);
    groups.set(row.outcome, g);
  }

  const prds = new Map<string, string | undefined>();
  for (const file of new Set([...groups.values()].flatMap((g) => g.files))) prds.set(file, await source.productFile(file));
  const jobFiles = graph === undefined || ![...prds.values()].some((t) => t !== undefined && /^##\s+Criteria\s*$/im.test(t)) ? [] : jobFilePaths(graph, prds.values());
  const jobTexts = (await Promise.all(jobFiles.map((f) => source.productFile(f)))).filter((t): t is string => t !== undefined);

  const byId = new Map(status.jobs.map((j) => [j.id, j]));
  const outcomes: OutcomeResult[] = [];
  const pending: { o: OutcomeResult; summary: string[]; preview: string | null }[] = [];
  for (const [outcome, g] of groups) {
    const jobs: OutcomeResult["jobs"] = [];
    for (const file of g.files) {
      const prd = prds.get(file);
      const id = /^#\s+(PRD-\d+)\b/m.exec(prd ?? "")?.[1];
      for (const j of prd === undefined ? [] : [...prdJobs(prd), ...(id === undefined ? [] : pursuingJobs(id, jobTexts))]) {
        if (jobs.some((x) => x.id === j.id)) continue;
        jobs.push({ id: j.id, title: j.title, proven: byId.get(j.id)?.proven === true });
      }
    }
    const unproven = jobs.filter((j) => !j.proven).map((j) => j.id);

    const text = await source.outcomeFile(outcome);
    let parsed: ReturnType<typeof parseOutcome> | undefined;
    try { if (text !== undefined) parsed = parseOutcome(outcome, "", text); } catch { parsed = undefined; }

    let reason: Reason | null = null;
    if (parsed === undefined) reason = "outcome_missing";
    else if ((repositoryOf(text!) ?? "").toLowerCase() !== status.repository.toLowerCase()) reason = "other_repository";
    else if (jobs.length === 0) reason = "no_jobs";
    else if (unproven.length > 0) reason = "jobs_unproven";

    const o: OutcomeResult = { outcome, title: parsed?.title ?? g.title, prds: g.prds, jobs, unproven, delivered: reason === null, reason, result: null };
    outcomes.push(o);
    if (reason === null) pending.push({ o, summary: parsed!.doneWhen, preview: previewOf(text!) });
  }

  if (pending.length > 0) {
    const [pulls, releases] = await Promise.all([source.mergedPulls(), source.releases()]);
    const required = new Set<string>(status.requiredChecks);
    for (const { o, summary, preview } of pending) {
      const changes: Change[] = [];
      let last = -Infinity;
      for (const j of o.jobs) {
        const runs = (byId.get(j.id)?.evidence ?? []).filter((e) => e.passed && required.has(e.checkType));
        const commits = [...new Set(runs.map((e) => e.commit).filter((c): c is string => c !== undefined))];
        const matched = pulls.filter((p) => commits.some((c) => c === p.headSha || c === p.mergeCommitSha));
        const unmatched = commits.filter((c) => !matched.some((p) => c === p.headSha || c === p.mergeCommitSha));
        changes.push({ job: j.id, pulls: matched.map((p) => ({ number: p.number, title: p.title, url: p.url, mergedAt: p.mergedAt })), commits: unmatched });
        const times = matched.length > 0 ? matched.map((p) => Date.parse(p.mergedAt)) : runs.map((e) => Date.parse(e.runAt));
        for (const t of times) if (Number.isFinite(t) && t > last) last = t;
      }
      const release = releases
        .filter((r) => Number.isFinite(Date.parse(r.publishedAt)) && Date.parse(r.publishedAt) >= last)
        .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt))[0] ?? null;
      o.result = { summary, changes, release, preview };
    }
  }
  return { repository: status.repository, outcomes };
}

const parts = (o: OutcomeResult) => { const done = o.jobs.filter((j) => j.proven).length; return `<progress max="${o.jobs.length}" value="${done}">${done} of ${o.jobs.length}</progress>`; };
const escape = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const GITHUB = /^https:\/\/github\.com\/[^\s"'<>]*$/;
const SHA = /^[0-9a-f]{7,64}$/;
const anchor = (attr: string, url: string, text: string) =>
  `<a ${attr} href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(text)}</a>`;

function renderOutcome(o: OutcomeResult, repository: string): string {
  const head = `<article data-outcome="${escape(o.outcome)}" data-state="${o.delivered ? "delivered" : "undelivered"}">` +
    `<span class="is" data-tone="${o.delivered ? "done" : "go"}">${o.delivered ? "Done" : "Being built"}</span>${o.jobs.length === 0 ? "" : by("code")}<h3>${escape(o.title)}</h3>`;
  const from = `<p>${escape(o.outcome)} · ${escape(o.prds.join(", "))}</p>`;
  if (!o.delivered || o.result === null) {
    const why = o.reason === "outcome_missing" ? "The outcome file could not be read."
      : o.reason === "other_repository" ? "The outcome names another repository."
      : o.reason === "no_jobs" ? "The outcome has no jobs yet."
      : "Not every job is proven.";
    const jobs = o.jobs.filter((j) => !j.proven).map((j) => `<li data-unproven="${escape(j.id)}">${escape(j.title)} <small>${escape(j.id)}</small></li>`).join("");
    return `${head}<p>${o.reason === undefined || o.jobs.length === 0 ? `No result yet. ${why}` : `${o.jobs.filter((j) => j.proven).length} of ${o.jobs.length} parts built and proven.`}</p>${o.jobs.length === 0 ? "" : parts(o)}${jobs === "" ? "" : `<h4>Still to do</h4><ul>${jobs}</ul>`}<details class="more"><summary>Where it is written</summary>${from}</details></article>`;
  }
  const r = o.result;
  const lines = r.summary.map((s) => `<li>${escape(s)}</li>`), rest = lines.length > 6 ? lines.splice(4) : [];
  const changes = r.changes.map((c) => {
    const title = o.jobs.find((j) => j.id === c.job)?.title ?? "";
    const links = [
      ...c.pulls.map((p) => (GITHUB.test(p.url) ? anchor("data-change", p.url, `#${p.number} ${p.title}`) : escape(`#${p.number} ${p.title}`))),
      ...c.commits.filter((sha) => SHA.test(sha)).map((sha) => anchor("data-change", `https://github.com/${repository}/commit/${sha}`, `commit ${sha.slice(0, 7)}`)),
    ];
    return `<li>${escape(c.job)} ${escape(title)}: ${links.length === 0 ? "no change found" : links.join(", ")}</li>`;
  }).join("");
  const release = r.release !== null && GITHUB.test(r.release.url)
    ? `<p>Release: ${anchor("data-release", r.release.url, r.release.name || r.release.tag)} (${escape(r.release.tag)}, ${escape(r.release.publishedAt)})</p>`
    : r.release !== null ? `<p>Release: ${escape(r.release.name || r.release.tag)} (${escape(r.release.tag)})</p>`
    : `<p>No release since it was delivered.</p>`;
  const preview = r.preview === null ? "" : `<p>Preview: ${anchor("data-preview", r.preview, r.preview)}</p>`;
  return `${head}<ul class="ticks">${lines.join("")}</ul>${rest.length === 0 ? "" : `<details class="more"><summary>Show ${rest.length} more</summary><ul class="ticks">${rest.join("")}</ul></details>`}${preview}<details class="more"><summary>How it was built</summary><p>Delivered: every job is proven.</p><h4>Merged changes</h4><ul>${changes}</ul>${release}${from}</details></article>`;
}

/** The results as a section of the page. Every value is escaped; no styles, no scripts. */
export function renderResults(results: Results): string {
  const body = results.outcomes.length === 0 ? "<p>No outcomes yet.</p>" : (() => {
    // What is being built and the last one done are what the owner looks for; the ones before are a press away.
    const last = results.outcomes.filter((o) => o.delivered).at(-1), earlier = results.outcomes.filter((o) => o.delivered && o !== last);
    const show = (l: readonly OutcomeResult[]) => l.map((o) => renderOutcome(o, results.repository)).join("");
    return show(results.outcomes.filter((o) => !o.delivered)) + (last === undefined ? "" : show([last])) + (earlier.length === 0 ? "" : `<details class="more"><summary>${earlier.length} earlier</summary>${show(earlier)}</details>`);
  })();
  return `<section id="results"><h2>What you asked for</h2>${body}</section>`;
}

/** The section shown when the results cannot be worked out. */
export function resultsUnavailable(): string {
  return `<section id="results"><h2>Results</h2><p>The results are unavailable: the records could not be read. Try again.</p></section>`;
}

const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const plainRepository = (r: string) => REPOSITORY.test(r) && !r.split("/").some((p) => p === "." || p === "..");
const API_HEADERS = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };

/**
 * Public repositories' files and history, read without a credential: files from raw.githubusercontent.com at main
 * (outcomes are read only from main, J-101), pull requests and releases from the GitHub API.
 */
export function githubResultSource(o: { fetch: (url: string, init?: any) => Promise<any>; repository: string; factoryRepository: string }): ResultSource {
  if (!plainRepository(o.repository)) throw new Error(`product repository must be owner/name, got "${o.repository}"`);
  if (!plainRepository(o.factoryRepository)) throw new Error(`factory repository must be owner/name, got "${o.factoryRepository}"`);
  const raw = async (repository: string, path: string): Promise<string | undefined> => {
    const res = await o.fetch(`https://raw.githubusercontent.com/${repository}/main/${path}`, { method: "GET" });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
    return String(await res.text());
  };
  const api = async (path: string): Promise<unknown[]> => {
    const res = await o.fetch(`https://api.github.com/repos/${o.repository}/${path}`, { method: "GET", headers: API_HEADERS });
    if (!res.ok) throw new Error(`the GitHub API answered ${res.status}`);
    const body = (await res.json()) as unknown;
    return Array.isArray(body) ? body : [];
  };
  return {
    async productFile(path) {
      if (path !== "graph.md" && !isPrdPath(path) && !JOB_PATH.test(path)) throw new Error(`not a product file: ${JSON.stringify(path)}`);
      return raw(o.repository, path);
    },
    async outcomeFile(path) {
      if (!isOutcomePath(path)) throw new Error(`not an outcome file: ${JSON.stringify(path)}`);
      return raw(o.factoryRepository, path);
    },
    async mergedPulls() {
      const out: MergedPull[] = [];
      for (const p of (await api("pulls?state=closed&per_page=100")) as Record<string, any>[]) {
        if (typeof p?.["merged_at"] !== "string" || typeof p["html_url"] !== "string" || !GITHUB.test(p["html_url"])) continue;
        out.push({
          number: Number(p["number"]), title: String(p["title"] ?? ""), url: p["html_url"],
          headSha: String(p["head"]?.["sha"] ?? ""),
          mergeCommitSha: typeof p["merge_commit_sha"] === "string" ? p["merge_commit_sha"] : null,
          mergedAt: p["merged_at"],
        });
      }
      return out;
    },
    async releases() {
      const out: Release[] = [];
      for (const r of (await api("releases?per_page=30")) as Record<string, any>[]) {
        if (r?.["draft"] === true || r?.["prerelease"] === true || typeof r?.["published_at"] !== "string") continue;
        if (typeof r["html_url"] !== "string" || !GITHUB.test(r["html_url"])) continue;
        const tag = String(r["tag_name"] ?? "");
        out.push({ tag, name: typeof r["name"] === "string" && r["name"] !== "" ? r["name"] : tag, url: r["html_url"], publishedAt: r["published_at"] });
      }
      return out;
    },
  };
}
