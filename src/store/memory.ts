// An in-memory GraphStore: the reference store for the contract suite, and for tests of code built on the store.
import type {
  ClaimRecord, DependencyChange, EdgeQuery, EscalationRecord, OutcomesRecord, RunRecord, Evidence, GraphEdge, GraphName, GraphNode, GraphStore, NewNode, NodeStatus,
} from "./graph-store.ts";

/** A copy of a record: plain objects, lists and dates by hand, which is many times faster than structuredClone; the rest by it (J-267). */
function copy<T>(v: T): T {
  if (typeof v !== "object" || v === null) return v;
  if (Array.isArray(v)) return v.map(copy) as T;
  if (v instanceof Date) return new Date(v) as T;
  if (Object.getPrototypeOf(v) !== Object.prototype) return structuredClone(v);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (k === "__proto__") return structuredClone(v); else out[k] = copy(x);
  return out as T;
}
const under = <T>(map: Map<string, T[]>, key: string, v: T) => { const l = map.get(key); if (l === undefined) map.set(key, [v]); else l.push(v); };

export class MemoryGraphStore implements GraphStore {
  readonly #nodes = new Map<string, GraphNode>();
  readonly #edges: GraphEdge[] = [];
  // J-267: what is looked up most, under what it is looked up by. Each list keeps the order things were added in.
  readonly #byKind = new Map<string, GraphNode[]>();
  readonly #bySrc = new Map<string, GraphEdge[]>();
  readonly #byDst = new Map<string, GraphEdge[]>();
  readonly #evidence = new Map<string, Evidence[]>();
  readonly #dependencyChanges: DependencyChange[] = [];
  readonly #anchors = new Map<string, Set<string>>();
  readonly #runs: RunRecord[] = [];
  readonly #escalations: EscalationRecord[] = [];
  readonly #claims: ClaimRecord[] = [];
  readonly #outcomes: OutcomesRecord[] = [];

  async addNode(node: NewNode): Promise<void> {
    if (this.#nodes.has(node.id)) throw new Error(`node ${node.id} already exists`);
    const own: GraphNode = copy({ ...node, status: node.status ?? "open" });
    this.#nodes.set(node.id, own);
    under(this.#byKind, own.kind, own);
  }

  async setStatus(id: string, status: NodeStatus): Promise<void> {
    const node = this.#nodes.get(id);
    if (!node) throw new Error(`no node ${id}`);
    node.status = status;
  }

  async addEdge(edge: GraphEdge): Promise<void> {
    for (const end of [edge.src, edge.dst]) if (!this.#nodes.has(end)) throw new Error(`no node ${end}`);
    const own = { ...edge };
    this.#edges.push(own);
    under(this.#bySrc, own.src, own);
    under(this.#byDst, own.dst, own);
  }

  async recordEvidence(evidence: Evidence): Promise<void> {
    if (!this.#nodes.has(evidence.testNode)) throw new Error(`no node ${evidence.testNode}`);
    under(this.#evidence, evidence.testNode, copy(evidence));
  }

  async recordDependencyChange(change: DependencyChange): Promise<void> {
    if (!this.#nodes.has(change.jobId)) throw new Error(`no node ${change.jobId}`);
    this.#dependencyChanges.push(copy(change));
  }

  async addAnchor(nodeId: string, assetRef: string): Promise<void> {
    if (!this.#nodes.has(nodeId)) throw new Error(`no node ${nodeId}`);
    if (assetRef.trim() === "") throw new Error(`empty anchor for ${nodeId}`);
    let set = this.#anchors.get(nodeId);
    if (!set) this.#anchors.set(nodeId, (set = new Set()));
    set.add(assetRef);
  }

  async recordRun(run: RunRecord): Promise<void> {
    if (this.#runs.some((r) => r.runId === run.runId)) throw new Error(`run ${run.runId} already recorded`);
    this.#runs.push(copy(run));
  }

  async recordEscalation(escalation: EscalationRecord): Promise<void> {
    if (this.#escalations.some((e) => e.id === escalation.id)) throw new Error(`escalation ${escalation.id} already recorded`);
    this.#escalations.push(copy(escalation));
  }

  async resolveEscalation(id: string, resolution: { resolvedAt: Date; changedOutcome: boolean }): Promise<void> {
    const e = this.#escalations.find((x) => x.id === id);
    if (!e) throw new Error(`no escalation ${id}`);
    if (e.resolvedAt) throw new Error(`escalation ${id} is already resolved`);
    e.resolvedAt = new Date(resolution.resolvedAt);
    e.changedOutcome = resolution.changedOutcome;
  }

  async listEscalations(): Promise<EscalationRecord[]> {
    return this.#escalations.map((e) => copy(e));
  }

  async recordClaim(claim: ClaimRecord): Promise<void> {
    if (this.#claims.some((c) => c.id === claim.id)) throw new Error(`claim ${claim.id} already recorded`);
    const intent = this.#nodes.get(claim.intentId);
    if (!intent || intent.kind !== "intent") throw new Error(`no intent ${claim.intentId}`);
    this.#claims.push(copy(claim));
  }

  async releaseClaim(id: string, release: { releasedAt: Date; reportedSuccess: boolean }): Promise<void> {
    const c = this.#claims.find((x) => x.id === id);
    if (!c) throw new Error(`no claim ${id}`);
    if (c.releasedAt) throw new Error(`claim ${id} is already released`);
    c.releasedAt = new Date(release.releasedAt);
    c.reportedSuccess = release.reportedSuccess;
  }

  async listClaims(): Promise<ClaimRecord[]> {
    return this.#claims.map((c) => copy(c));
  }

  async recordOutcomes(outcomes: OutcomesRecord): Promise<void> {
    this.#outcomes.push(copy(outcomes));
  }

  async listOutcomes(): Promise<OutcomesRecord[]> {
    return this.#outcomes.map((o) => copy(o));
  }

  async listRuns(): Promise<RunRecord[]> {
    return this.#runs.map((r) => copy(r));
  }

  async listAnchors(nodeId: string): Promise<string[]> {
    return [...(this.#anchors.get(nodeId) ?? [])];
  }

  async getNode(id: string): Promise<GraphNode | undefined> {
    const node = this.#nodes.get(id);
    return node && copy(node);
  }

  async listNodes(query: { graph?: GraphName; kind?: string }): Promise<GraphNode[]> {
    return (query.kind === undefined ? [...this.#nodes.values()] : this.#byKind.get(query.kind) ?? [])
      .filter((n) => query.graph === undefined || n.graph === query.graph)
      .map((n) => copy(n));
  }

  async listEdges(query: EdgeQuery): Promise<GraphEdge[]> {
    const near = query.src !== undefined ? this.#bySrc.get(query.src) ?? [] : query.dst !== undefined ? this.#byDst.get(query.dst) ?? [] : this.#edges;
    return near
      .filter((e) => (query.kind === undefined || e.kind === query.kind)
        && (query.src === undefined || e.src === query.src)
        && (query.dst === undefined || e.dst === query.dst))
      .map((e) => ({ ...e }));
  }

  async listEvidence(testNode: string): Promise<Evidence[]> {
    return (this.#evidence.get(testNode) ?? []).map(copy);
  }

  async listDependencyChanges(): Promise<DependencyChange[]> {
    return this.#dependencyChanges.map((c) => copy(c));
  }
}
