// J-106 slice: a product's jobs, read from its own graph.md and prd/ files (ADR-0022), and its frontier, computed by
// the coordinator's code (src/coordinator/frontier.ts) over those jobs. Everything here is read from the product
// repository, whose graph the product owner's model wrote: it is parsed strictly, and reaches a model only as marked
// data. Tests: tests/J-106/product-jobs.test.ts.
//
// The product's proof evidence is not recorded yet, so no product job counts as proven: the frontier is the jobs
// that require nothing. The graph's Status column is a cache and is never read as proof.
import type { CheckType } from "../store/graph-store.ts";
import { MemoryGraphStore } from "../store/memory.ts";
import { buildBrief, dispatchNext, type Brief } from "../coordinator/coordinator.ts";
import { prdJobs } from "../reviewer/reviewer.ts";

export interface ProductJob {
  id: string;
  title: string;
  requires: string[];
  anchors: string[];
  criteria: string[];
}

const JOB_ID = /^J-[0-9]{1,6}$/;
const JOBS_HEADER = "| Job | Title | Requires | Anchors | Status |";
const OUTCOMES_HEADER = "| ID | Outcome | Factory outcome |";
const PRD_LINK = /^\[(PRD-[0-9]{3,6})\]\((prd\/[A-Za-z0-9][A-Za-z0-9._-]*\.md)\)$/;
/** The product's checks, under which the proof query would decide a product job (none recorded yet). */
export const PRODUCT_CHECKS: readonly CheckType[] = ["integration"];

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
  return tableRows(graph.split("\n"), "Outcomes", OUTCOMES_HEADER).map((row) => {
    const m = PRD_LINK.exec(cells(row)[0] ?? "");
    if (!m) throw new Error(`the Outcomes table has a row with no PRD link: ${row}`);
    return m[2]!;
  });
}

/** The product's jobs: the Jobs table of graph.md, with each job's criteria from its PRD. Malformed is an error. */
export function parseProductJobs(graph: string, readPrd: (path: string) => string | undefined): ProductJob[] {
  const criteria = new Map<string, string[]>();
  for (const path of prdFiles(graph)) {
    const text = readPrd(path);
    if (text === undefined) throw new Error(`${path} is linked from graph.md but is not in the repository`);
    for (const j of prdJobs(text)) criteria.set(j.id, j.criteria);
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
    jobs.push({ id, title, requires: req, anchors: bare as string[], criteria: criteria.get(id) ?? [] });
  }
  for (const j of jobs) {
    const missing = j.requires.find((r) => !jobs.some((k) => k.id === r));
    if (missing !== undefined) throw new Error(`${j.id} requires ${missing}, which is not in the Jobs table`);
  }
  return jobs;
}

/** The product's jobs as a graph store, for the coordinator's code. */
export async function productStore(jobs: readonly ProductJob[]): Promise<MemoryGraphStore> {
  const store = new MemoryGraphStore();
  for (const j of jobs) await store.addNode({ id: j.id, graph: "prd", kind: "job", title: j.title, payload: { criteria: j.criteria } });
  for (const j of jobs) {
    for (const r of j.requires) await store.addEdge({ src: j.id, dst: r, kind: "requires" });
    for (const a of j.anchors) await store.addAnchor(j.id, a);
  }
  return store;
}

/** The top job on the product's frontier and its brief, assembled by the coordinator; undefined if none. */
export async function nextProductJob(jobs: readonly ProductJob[], now: Date, capChars = 16_000): Promise<{ job: ProductJob; brief: Brief } | undefined> {
  const store = await productStore(jobs);
  const next = await dispatchNext(store, PRODUCT_CHECKS, now);
  if (next === undefined) return undefined;
  const brief = await buildBrief(store, next.intentId, { changedSince: () => true, capChars });
  return { job: jobs.find((j) => j.id === next.jobId)!, brief };
}
