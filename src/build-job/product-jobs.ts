// J-106 slice: a product's jobs, read from its own graph.md and prd/ files (ADR-0022), and its frontier, computed by
// the coordinator's code (src/coordinator/frontier.ts) over those jobs. Everything here is read from the product
// repository, whose graph the product owner's model wrote: it is parsed strictly, and reaches a model only as marked
// data. Tests: tests/J-106/product-jobs.test.ts.
//
// The product's store is its jobs, from graph.md, and then its records (src/store/github-records.ts): the evidence
// and challenges the gate alone writes to the product's records branch. The graph is the only source of jobs: a
// record that adds a job, changes a job's status, or names a job the graph does not have is refused, and the whole
// store with it. The graph's Status column is a cache and is never read as proof.
//
// A product's checks, and how they map onto the proof query (J-201): the product's CI has two required checks: the
// job named `test` (src/gate/job-writer.ts REQUIRED_CHECK), and its type check, the CI job named `typecheck`
// (ADR-0027). `test` runs every test in the product's tests/ (unit tests under Node and browser tests in a real
// Chromium against the app served by `npm start`, ADR-0024), so a passing run on a commit is a passing run of each of
// the job's own tests there. The gate records `test` as one "integration" evidence record per test file of the job,
// and `typecheck` as one "type_check" record each (src/gate/job-evidence.ts); PRODUCT_CHECKS are the two check types
// the proof query requires of a product job.
import { criteriaOf } from "../planning/criteria.ts";
import type { CheckType } from "../store/graph-store.ts";
import { MemoryGraphStore } from "../store/memory.ts";
import { replayInto, type ReadState, type StateRecord } from "../store/records.ts";
import { buildBrief, dispatchNext, type Brief } from "../coordinator/coordinator.ts";
import { doneWhenOf, prdJobs } from "../reviewer/reviewer.ts";

export const CRITERION_NODE = "criterion";

export interface ProductJob {
  id: string;
  title: string;
  requires: string[];
  anchors: string[];
  criteria: string[];
  /** J-126 (ADR-0042): each criterion's subject, where the PRD gives one; absent when none does. */
  subjects?: (string | undefined)[];
  /** J-127: the criteria each criterion replaces, where the PRD names any. */
  replaces?: (string[] | undefined)[];
  /** J-129: the live criteria each criterion refines, or shares only a subject with. */
  refines?: (string[] | undefined)[];
  unrelated?: (string[] | undefined)[];
  /** J-133: the PRD the job is in, and the outcome lines (its Done when, from 1) each criterion serves. */
  prd?: string;
  serves?: (number[] | undefined)[];
}

/** J-133 (ADR-0042 point 1): an outcome's Done when line, as a node of the product graph: "PRD-008#2". */
export const OUTCOME_LINE = "outcome-line";
export interface OutcomeLine { id: string; prd: string; text: string }

const JOB_ID = /^J-[0-9]{1,6}$/;
const JOBS_HEADER = "| Job | Title | Requires | Anchors | Status |";
const OUTCOMES_HEADER = "| ID | Outcome | Factory outcome |";
const PRD_LINK = /^\[(PRD-[0-9]{3,6})\]\((prd\/[A-Za-z0-9][A-Za-z0-9._-]*\.md)\)$/;
/** The check types the proof query requires of a product job. */
export const PRODUCT_CHECKS: readonly CheckType[] = ["integration", "type_check"];
/** Each required check of a product's CI, by its name, and the check type its passing run is recorded as. */
export const PRODUCT_CHECK_TYPES: Readonly<Record<string, CheckType>> = { test: "integration", typecheck: "type_check" };

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

function tableRows(lines: string[], heading: string, header: string): string[] {
  const at = lines.findIndex((l) => l.trim() === `## ${heading}`);
  if (at < 0) return [];
  let i = at + 1;
  while (i < lines.length && lines[i]!.trim() === "") i++;
  if (lines[i]?.trim() !== header) throw new Error(`the ${heading} table's header is not ${header}`);
  const rows: string[] = [];
  for (let j = i + 2; j < lines.length && lines[j]!.trim().startsWith("|"); j++) rows.push(lines[j]!);
  return rows;
}

/** The PRD files the graph's Outcomes table links to. */
export function prdFiles(graph: string): string[] {
  return prdLinks(graph).map((l) => l.path);
}

function prdLinks(graph: string): { id: string; path: string }[] {
  return tableRows(graph.split("\n"), "Outcomes", OUTCOMES_HEADER).map((row) => {
    const m = PRD_LINK.exec(cells(row)[0] ?? "");
    if (!m) throw new Error(`the Outcomes table has a row with no PRD link: ${row}`);
    return { id: m[1]!, path: m[2]! };
  });
}

/** J-133: every PRD's Done when lines, in the Outcomes table's order. */
export function outcomeLines(graph: string, readPrd: (path: string) => string | undefined): OutcomeLine[] {
  const out: OutcomeLine[] = [];
  for (const { id, path } of prdLinks(graph)) {
    const text = readPrd(path);
    if (text === undefined) throw new Error(`${path} is linked from graph.md but is not in the repository`);
    doneWhenOf(text).forEach((line, i) => out.push({ id: `${id}#${i + 1}`, prd: id, text: line }));
  }
  return out;
}

/** The product's jobs: the Jobs table of graph.md, with each job's criteria from its PRD. Malformed is an error. */
export function parseProductJobs(graph: string, readPrd: (path: string) => string | undefined): ProductJob[] {
  const criteria = new Map<string, string[]>();
  const subjects = new Map<string, (string | undefined)[]>();
  const replacing = new Map<string, (string[] | undefined)[]>();
  const refining = new Map<string, (string[] | undefined)[]>();
  const unrelating = new Map<string, (string[] | undefined)[]>();
  const prdOf = new Map<string, string>();
  const serving = new Map<string, (number[] | undefined)[]>();
  for (const { id: prdId, path } of prdLinks(graph)) {
    const text = readPrd(path);
    if (text === undefined) throw new Error(`${path} is linked from graph.md but is not in the repository`);
    for (const j of prdJobs(text)) { prdOf.set(j.id, prdId); if (j.serves) serving.set(j.id, j.serves); criteria.set(j.id, j.criteria); if (j.subjects) subjects.set(j.id, j.subjects); if (j.replaces) replacing.set(j.id, j.replaces); if (j.refines) refining.set(j.id, j.refines); if (j.unrelated) unrelating.set(j.id, j.unrelated); }
  }
  const jobs: ProductJob[] = [];
  for (const row of tableRows(graph.split("\n"), "Jobs", JOBS_HEADER)) {
    const c = cells(row);
    if (c.length !== 5) throw new Error(`a Jobs row does not have five cells: ${row}`);
    const [id, title, requires, anchors] = c as [string, string, string, string];
    if (!JOB_ID.test(id)) throw new Error(`a Jobs row's ID is not a job ID: ${id}`);
    if (jobs.some((j) => j.id === id)) throw new Error(`${id} is in the Jobs table twice`);
    const req = requires === "" ? [] : requires.split(",").map((r) => r.trim());
    if (!req.every((r) => JOB_ID.test(r))) throw new Error(`${id}'s requires is not a list of job IDs: ${requires}`);
    const anchorList = anchors === "" ? [] : anchors.split(",").map((a) => a.trim());
    const bare = anchorList.map((a) => /^`([^`]+)`$/.exec(a)?.[1]);
    if (bare.some((a) => a === undefined)) throw new Error(`${id}'s anchors are not a list of \`paths\`: ${anchors}`);
    const subj = subjects.get(id);
    const repl = replacing.get(id), refi = refining.get(id), unre = unrelating.get(id);
    const prd = prdOf.get(id), serv = serving.get(id);
    jobs.push({ id, title, requires: req, anchors: bare as string[], criteria: criteria.get(id) ?? [], ...(prd && serv ? { prd, serves: serv } : {}), ...(subj ? { subjects: subj } : {}), ...(repl ? { replaces: repl } : {}), ...(refi ? { refines: refi } : {}), ...(unre ? { unrelated: unre } : {}) });
  }
  for (const j of jobs) {
    const missing = j.requires.find((r) => !jobs.some((k) => k.id === r));
    if (missing !== undefined) throw new Error(`${j.id} requires ${missing}, which is not in the Jobs table`);
  }
  return jobs;
}

/** Refuses a record that would make the records, not the graph, say what the product's jobs are. */
function admitProductRecord(jobs: readonly ProductJob[]) {
  const isJob = (id: string) => jobs.some((j) => j.id === id);
  return (op: StateRecord) => {
    if (op.op === "node" && op.node.graph === "prd") throw new Error(`a record may not add ${op.node.id}: jobs come only from graph.md`);
    if (op.op === "status" && isJob(op.id)) throw new Error(`a record may not set ${op.id}'s status: the proof query decides it`);
    if (op.op === "edge" && op.edge.kind === "requires") throw new Error(`a record may not add a requires edge from ${op.edge.src}: jobs come only from graph.md`);
  };
}

/**
 * The product's jobs, and then its records if given, as a graph store for the coordinator's code and the proof
 * query. Throws, naming the file and line, if a record is refused or names a job the graph does not have.
 */
export async function productStore(jobs: readonly ProductJob[], records?: ReadState, o: { createdAt?: ReadonlyMap<string, string>; lines?: readonly OutcomeLine[] } = {}): Promise<MemoryGraphStore> {
  const store = new MemoryGraphStore();
  // createdAt (J-124): when the job was proposed, for lead time (kit WO1); computed from the records by the caller.
  for (const j of jobs) {
    const created = o.createdAt?.get(j.id);
    await store.addNode({ id: j.id, graph: "prd", kind: "job", title: j.title, payload: { criteria: j.criteria, ...(created ? { createdAt: created } : {}) } });
  }
  // J-126 (ADR-0042): each criterion is a node of the product graph, with its job and its subject.
  for (const c of criteriaOf(jobs)) {
    await store.addNode({ id: c.id, graph: "prd", kind: CRITERION_NODE, title: c.text.slice(0, 200), payload: { job: c.job, text: c.text, ...(c.subject ? { subject: c.subject } : {}), ...(c.replaces ? { replaces: c.replaces } : {}), ...(c.refines ? { refines: c.refines } : {}), ...(c.unrelated ? { unrelated: c.unrelated } : {}) } });
  }
  // J-133: the outcome's Done when lines, and a "derived_from" edge from each criterion to each line it serves.
  const lineIds = new Set<string>();
  for (const l of o.lines ?? []) {
    await store.addNode({ id: l.id, graph: "prd", kind: OUTCOME_LINE, title: l.text.slice(0, 200), payload: { prd: l.prd, text: l.text } });
    lineIds.add(l.id);
  }
  for (const j of jobs) {
    if (!j.prd || !j.serves) continue;
    for (const [i, ns] of j.serves.entries()) {
      for (const n of ns ?? []) if (lineIds.has(`${j.prd}#${n}`)) await store.addEdge({ src: `${j.id}#${i + 1}`, dst: `${j.prd}#${n}`, kind: "derived_from" });
    }
  }
  for (const j of jobs) {
    for (const r of j.requires) await store.addEdge({ src: j.id, dst: r, kind: "requires" });
    for (const a of j.anchors) await store.addAnchor(j.id, a);
  }
  if (records) await replayInto(store, records, admitProductRecord(jobs));
  return store;
}

/** The top job on the product's frontier and its brief, assembled by the coordinator; undefined if none. */
export async function nextProductJob(jobs: readonly ProductJob[], now: Date, records?: ReadState, capChars = 16_000): Promise<{ job: ProductJob; brief: Brief } | undefined> {
  const store = await productStore(jobs, records);
  const next = await dispatchNext(store, PRODUCT_CHECKS, now);
  if (next === undefined) return undefined;
  const brief = await buildBrief(store, next.intentId, { changedSince: () => true, capChars });
  return { job: jobs.find((j) => j.id === next.jobId)!, brief };
}
