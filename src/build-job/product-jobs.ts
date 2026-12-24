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
import { doneWhenOf, prdCriteria, prdJobs, type SourcedCriterion } from "../reviewer/reviewer.ts";
import { latestIntegrationRun } from "../proof/proven.ts";
import type { EnterpriseMandate } from "../enterprise/mandates.ts";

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
  /**
   * J-135 (ADR-0045 point 3): the criteria the job pursues, by ID. For a PRD of the new shape, from its "Pursues:"
   * line, and the job's criteria are those criteria's texts; for the old shape, the job's own "J-n#m", where its PRD
   * names the lines they serve.
   */
  pursues?: string[];
}

/** J-135: a criterion of a new-shape PRD, with the PRD it belongs to. */
export interface SourceCriterion extends SourcedCriterion { prd: string }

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

/** J-135: the criteria a test of the product may name: every criterion by source its jobs pursue; none for the old shape. */
export function productCriteriaOf(jobs: readonly ProductJob[]): string[] {
  return [...new Set(jobs.flatMap((j) => (j.pursues ?? []).filter((x) => !x.startsWith(`${j.id}#`))))];
}

/**
 * J-146 follow-up (J-140's move): the job files a reader must fetch beside the PRDs. A new-shape product (a PRD with
 * "## Criteria") keeps each job no PRD holds in jobs/<J-n>.md; an old-shape product has none.
 */
export function jobFilePaths(graph: string, prdTexts: Iterable<string | undefined>): string[] {
  const texts = [...prdTexts].filter((t): t is string => t !== undefined);
  if (!texts.some((t) => /^##\s+Criteria\s*$/im.test(t))) return [];
  const held = new Set(texts.flatMap((t) => [...t.matchAll(/^###\s+(J-[0-9]{1,6})\b/gm)].map((m) => m[1]!)));
  return tableRows(graph.split("\n"), "Jobs", JOBS_HEADER).map((r) => cells(r)[0] ?? "").filter((id) => JOB_ID.test(id) && !held.has(id)).map((id) => `jobs/${id}.md`);
}

/** J-146: graph.md's "## Aliases" table, | Old | New |: old criterion IDs and the IDs they now have. */
export function criterionAliases(graph: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = graph.split("\n");
  const at = lines.findIndex((l) => l.trim() === "## Aliases");
  if (at < 0) return out;
  let i = at + 1;
  while (i < lines.length && !lines[i]!.trim().startsWith("|")) i++;
  for (let j = i + 2; j < lines.length && lines[j]!.trim().startsWith("|"); j++) {
    const [old, now] = cells(lines[j]!);
    if (old && now) out.set(old, now);
  }
  return out;
}

/** The aliases of the graph each jobs list came from (J-146), so productStore reads records through them. */
const ALIASES = new WeakMap<readonly ProductJob[], ReadonlyMap<string, string>>();
/** A new-shape product's criteria and lines, by the jobs list parsed with them, for productStore's defaults. */
const SOURCED = new WeakMap<readonly ProductJob[], { criteria: SourceCriterion[]; lines: OutcomeLine[] }>();

/** J-135: every criterion of the product's new-shape PRDs, in the Outcomes table's order. */
export function sourceCriteria(graph: string, readPrd: (path: string) => string | undefined): SourceCriterion[] {
  const out: SourceCriterion[] = [];
  for (const { id, path } of prdLinks(graph)) {
    const text = readPrd(path);
    if (text === undefined) throw new Error(`${path} is linked from graph.md but is not in the repository`);
    for (const c of prdCriteria(text)) out.push({ ...c, prd: id });
  }
  return out;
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
export function parseProductJobs(graph: string, readPrd: (path: string) => string | undefined, o: { delivered?: ReadonlySet<string> } = {}): ProductJob[] {
  const criteria = new Map<string, string[]>();
  const subjects = new Map<string, (string | undefined)[]>();
  const replacing = new Map<string, (string[] | undefined)[]>();
  const refining = new Map<string, (string[] | undefined)[]>();
  const unrelating = new Map<string, (string[] | undefined)[]>();
  const prdOf = new Map<string, string>();
  const serving = new Map<string, (number[] | undefined)[]>();
  // J-135: new-shape PRDs list their criteria once; their jobs pursue criteria by ID. A product uses one shape.
  const sourced = new Map<string, SourcedCriterion>();
  const pursuing = new Map<string, string[]>();
  const shapes = new Set<"old" | "new">();
  for (const { id: prdId, path } of prdLinks(graph)) {
    const text = readPrd(path);
    if (text === undefined) throw new Error(`${path} is linked from graph.md but is not in the repository`);
    const isNew = /^##\s+Criteria\s*$/im.test(text);
    shapes.add(isNew ? "new" : "old");
    if (isNew) {
      for (const c of prdCriteria(text)) {
        if (sourced.has(c.id)) throw new Error(`${c.id} is in two PRDs`);
        sourced.set(c.id, c);
      }
      for (const j of prdJobs(text)) {
        prdOf.set(j.id, prdId);
        if (!j.pursues || j.pursues.length === 0) throw new Error(`${j.id} pursues no criterion: give it a line "Pursues: ${prdId}-C1, …"`);
        pursuing.set(j.id, j.pursues);
      }
      continue;
    }
    for (const j of prdJobs(text)) { prdOf.set(j.id, prdId); if (j.serves) serving.set(j.id, j.serves); criteria.set(j.id, j.criteria); if (j.subjects) subjects.set(j.id, j.subjects); if (j.replaces) replacing.set(j.id, j.replaces); if (j.refines) refining.set(j.id, j.refines); if (j.unrelated) unrelating.set(j.id, j.unrelated); }
  }
  // J-146 (ADR-0045 point 3): in a new-shape product, a job no PRD holds sits in its own file, jobs/<J-n>.md.
  if (shapes.has("new")) {
    for (const row of tableRows(graph.split("\n"), "Jobs", JOBS_HEADER)) {
      const id = cells(row)[0] ?? "";
      if (!JOB_ID.test(id) || pursuing.has(id) || criteria.has(id)) continue;
      const text = readPrd(`jobs/${id}.md`);
      if (text === undefined) throw new Error(`${id} is in graph.md, but no PRD holds it and there is no jobs/${id}.md`);
      const j = prdJobs(text).find((x) => x.id === id);
      if (!j || !j.pursues || j.pursues.length === 0) throw new Error(`jobs/${id}.md does not hold ${id} with a "Pursues:" line`);
      pursuing.set(id, j.pursues);
    }
  }
  if (shapes.size > 1) throw new Error("the product's PRDs mix two shapes: list criteria under \"## Criteria\" with \"Pursues:\" lines in every PRD, or in none");
  for (const [job, ids] of pursuing) {
    const missing = ids.find((x) => !sourced.has(x));
    if (missing !== undefined) throw new Error(`${job} pursues ${missing}, which no PRD of the product lists`);
    criteria.set(job, ids.map((x) => sourced.get(x)!.text));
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
    const prd = prdOf.get(id), serv = serving.get(id), purs = pursuing.get(id);
    const own = prd && serv ? { prd, serves: serv, pursues: (criteria.get(id) ?? []).map((_, i) => `${id}#${i + 1}`) } : {};
    jobs.push({ id, title, requires: req, anchors: bare as string[], criteria: criteria.get(id) ?? [], ...(purs ? { ...(prd ? { prd } : {}), pursues: [...purs] } : own), ...(subj ? { subjects: subj } : {}), ...(repl ? { replaces: repl } : {}), ...(refi ? { refines: refi } : {}), ...(unre ? { unrelated: unre } : {}) });
  }
  ALIASES.set(jobs, criterionAliases(graph));
  // J-140 follow-up: a new-shape product's criteria and lines go with its jobs, so every reader's store holds them.
  if (shapes.has("new")) SOURCED.set(jobs, { criteria: sourceCriteria(graph, readPrd), lines: outcomeLines(graph, readPrd) });
  for (const j of jobs) {
    // J-147 (ADR-0047 point 4): a job that left graph.md is met only if its final delivery is recorded.
    const missing = j.requires.find((r) => !jobs.some((k) => k.id === r) && !o.delivered?.has(r));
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
export async function productStore(jobs: readonly ProductJob[], records?: ReadState, o: { createdAt?: ReadonlyMap<string, string>; lines?: readonly OutcomeLine[]; criteria?: readonly SourceCriterion[]; mandates?: readonly EnterpriseMandate[] } = {}): Promise<MemoryGraphStore> {
  const store = new MemoryGraphStore();
  // J-140 follow-up: a new-shape product's criteria and lines, when the caller gave none.
  const sourced = SOURCED.get(jobs);
  if (sourced) o = { ...o, criteria: o.criteria ?? sourced.criteria, lines: o.lines ?? sourced.lines };
  // createdAt (J-124): when the job was proposed, for lead time (kit WO1); computed from the records by the caller.
  for (const j of jobs) {
    const created = o.createdAt?.get(j.id);
    await store.addNode({ id: j.id, graph: "prd", kind: "job", title: j.title, payload: { criteria: j.criteria, ...(created ? { createdAt: created } : {}) } });
  }
  // J-126 (ADR-0042): each criterion is a node of the product graph, with its job and its subject (the old shape).
  const isNewShape = (j: ProductJob) => j.pursues !== undefined && !j.pursues.every((x) => x.startsWith(`${j.id}#`));
  for (const c of criteriaOf(jobs.filter((j) => !isNewShape(j)))) {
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
      for (const n of ns ?? []) {
        if (!lineIds.has(`${j.prd}#${n}`)) continue;
        await store.addEdge({ src: `${j.id}#${i + 1}`, dst: `${j.prd}#${n}`, kind: "derived_from" });
        await store.addEdge({ src: `${j.id}#${i + 1}`, dst: `${j.prd}#${n}`, kind: "serves" }); // J-135, the kit's name
      }
    }
  }
  // J-135 (ADR-0045): criteria by source, the lines they serve, each PRD as an outcome its lines are part of, and the
  // criteria each job pursues.
  for (const c of o.criteria ?? []) {
    await store.addNode({ id: c.id, graph: "prd", kind: CRITERION_NODE, title: c.text.slice(0, 200), payload: { source: c.prd, text: c.text, ...(c.subject ? { subject: c.subject } : {}), ...(c.serves ? { serves: c.serves } : {}), ...(c.replaces ? { replaces: c.replaces } : {}), ...(c.refines ? { refines: c.refines } : {}), ...(c.unrelated ? { unrelated: c.unrelated } : {}) } });
    for (const n of c.serves ?? []) if (lineIds.has(`${c.prd}#${n}`)) await store.addEdge({ src: c.id, dst: `${c.prd}#${n}`, kind: "serves" });
  }
  for (const prd of new Set((o.lines ?? []).map((l) => l.prd))) {
    if (!(await store.getNode(prd))) await store.addNode({ id: prd, graph: "prd", kind: "outcome", title: prd, payload: {} });
  }
  for (const l of o.lines ?? []) await store.addEdge({ src: l.id, dst: l.prd, kind: "part_of" });
  for (const j of jobs) {
    for (const c of j.pursues ?? j.criteria.map((_, i) => `${j.id}#${i + 1}`)) if (await store.getNode(c)) await store.addEdge({ src: j.id, dst: c, kind: "pursues" });
  }
  // J-137 (ADR-0047 point 5): enterprise mandates, made of criteria and concepts; each criterion of a product mandate
  // (one serving an outcome line) inherits every in-force mandate with criteria whose scope is every job.
  const inheritable: string[] = [];
  for (const m of o.mandates ?? []) {
    if (m.status !== "in-force") continue;
    await store.addNode({ id: m.id, graph: "enterprise", kind: "requirement", title: m.title, payload: { scope: m.scope } });
    for (const c of m.criteria) {
      await store.addNode({ id: c.id, graph: "enterprise", kind: CRITERION_NODE, title: c.text.slice(0, 200), payload: { source: m.id, text: c.text, check: c.check } });
      await store.addEdge({ src: c.id, dst: m.id, kind: "serves" });
    }
    for (const k of m.concepts) {
      await store.addNode({ id: k.id, graph: "enterprise", kind: "concept", title: k.text.slice(0, 200), payload: { source: m.id, text: k.text } });
      await store.addEdge({ src: k.id, dst: m.id, kind: "part_of" });
    }
    if (m.criteria.length > 0 && m.scope === "every-job") inheritable.push(m.id);
  }
  if (inheritable.length > 0) {
    for (const c of await store.listNodes({ graph: "prd", kind: CRITERION_NODE })) {
      const servesLine = (await store.listEdges({ kind: "serves", src: c.id })).some((e) => lineIds.has(e.dst));
      if (servesLine) for (const m of inheritable) await store.addEdge({ src: c.id, dst: m, kind: "inherits" });
    }
  }
  // J-150 (kit 0.16.0): a criterion that holds earlier mandates, an outcome's "everything else still works".
  for (const c of o.criteria ?? []) {
    for (const m of c.holds ?? []) {
      if (m === c.prd) throw new Error(`${c.id} holds ${m}, its own PRD; it holds earlier mandates`);
      const node = await store.getNode(m);
      if (!node || !(node.kind === "outcome" || node.kind === "requirement" || node.kind === "decision")) throw new Error(`${c.id} holds ${m}, which this product does not have`);
      await store.addEdge({ src: c.id, dst: m, kind: "holds" });
    }
  }
  // J-147 (ADR-0047 point 4): a job graph.md no longer holds is history, and its records load, only if it was
  // delivered: a job requires it (parseProductJobs checked it against the delivered set), or the records hold its final
  // delivery. Records of any other job graph.md does not hold are refused, as before (J-106).
  const history = new Set<string>();
  for (const j of jobs) for (const r of j.requires) if (!jobs.some((k) => k.id === r)) history.add(r);
  if (records) {
    for (const line of ((await records("nodes.jsonl")) ?? "").split("\n")) {
      const m = /"kind":"delivery"/.test(line) && /"final":true/.test(line) ? /"job":"(J-[0-9]{1,6})"/.exec(line) : null;
      if (m && !jobs.some((k) => k.id === m[1])) history.add(m[1]!);
    }
  }
  for (const h of history) await store.addNode({ id: h, graph: "prd", kind: "job", title: h, payload: { history: true } });
  for (const j of jobs) {
    for (const r of j.requires) await store.addEdge({ src: j.id, dst: r, kind: "requires" });
    for (const a of j.anchors) await store.addAnchor(j.id, a);
  }
  // J-146: records name criteria by their old IDs until a product moves; read them through its aliases.
  const aliases = ALIASES.get(jobs);
  const through: ReadState | undefined = records && aliases && aliases.size > 0
    ? async (f) => {
      let t = await records(f);
      if (t === undefined) return t;
      for (const [old, now] of aliases) t = t.split(`"${old}"`).join(`"${now}"`);
      return t;
    }
    : records;
  if (through) await replayInto(store, through, admitProductRecord(jobs));
  // J-135, J-137: each test proves the criteria its latest record of any check type names, where they are nodes.
  for (const t of await store.listNodes({ graph: "exploration", kind: "test" })) {
    const evidence = await store.listEvidence(t.id);
    const named = new Set<string>(latestIntegrationRun(evidence)?.criteria ?? []);
    for (const type of new Set(evidence.map((e) => e.checkType))) {
      const latest = evidence.filter((e) => e.checkType === type).sort((a, b) => b.runAt.getTime() - a.runAt.getTime())[0];
      for (const c of latest?.criteria ?? []) named.add(c);
    }
    for (const c of named) {
      const node = await store.getNode(c);
      if (node?.kind !== CRITERION_NODE) continue;
      if ((await store.listEdges({ kind: "proves", src: t.id, dst: c })).length === 0) await store.addEdge({ src: t.id, dst: c, kind: "proves" });
    }
  }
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
