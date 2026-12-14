// An in-memory GraphStore: the reference store for the contract suite, and for tests of code built on the store.
import type {
  ClaimRecord, DependencyChange, EdgeQuery, EscalationRecord, OutcomesRecord, RunRecord, Evidence, GraphEdge, GraphName, GraphNode, GraphStore, NewNode, NodeStatus, RequirementWaiver,
} from "./graph-store.ts";

export class MemoryGraphStore implements GraphStore {
  readonly #nodes = new Map<string, GraphNode>();
  readonly #edges: GraphEdge[] = [];
  readonly #evidence: Evidence[] = [];
  readonly #waivers: RequirementWaiver[] = [];
  readonly #dependencyChanges: DependencyChange[] = [];
  readonly #anchors = new Map<string, Set<string>>();
  readonly #runs: RunRecord[] = [];
  readonly #escalations: EscalationRecord[] = [];
  readonly #claims: ClaimRecord[] = [];
  readonly #outcomes: OutcomesRecord[] = [];

  async addNode(node: NewNode): Promise<void> {
    if (this.#nodes.has(node.id)) throw new Error(`node ${node.id} already exists`);
    this.#nodes.set(node.id, structuredClone({ ...node, status: node.status ?? "open" }));
  }

  async setStatus(id: string, status: NodeStatus): Promise<void> {
    const node = this.#nodes.get(id);
    if (!node) throw new Error(`no node ${id}`);
    node.status = status;
  }

  async addEdge(edge: GraphEdge): Promise<void> {
    for (const end of [edge.src, edge.dst]) if (!this.#nodes.has(end)) throw new Error(`no node ${end}`);
    this.#edges.push({ ...edge });
  }

  async recordEvidence(evidence: Evidence): Promise<void> {
    if (!this.#nodes.has(evidence.testNode)) throw new Error(`no node ${evidence.testNode}`);
    this.#evidence.push(structuredClone(evidence));
  }

  async addWaiver(waiver: RequirementWaiver): Promise<void> {
    for (const end of [waiver.jobId, waiver.requirementId]) if (!this.#nodes.has(end)) throw new Error(`no node ${end}`);
    this.#waivers.push(structuredClone(waiver));
  }

  async recordDependencyChange(change: DependencyChange): Promise<void> {
    if (!this.#nodes.has(change.jobId)) throw new Error(`no node ${change.jobId}`);
    this.#dependencyChanges.push(structuredClone(change));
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
    this.#runs.push(structuredClone(run));
  }

  async recordEscalation(escalation: EscalationRecord): Promise<void> {
    if (this.#escalations.some((e) => e.id === escalation.id)) throw new Error(`escalation ${escalation.id} already recorded`);
    this.#escalations.push(structuredClone(escalation));
  }

  async resolveEscalation(id: string, resolution: { resolvedAt: Date; changedOutcome: boolean }): Promise<void> {
    const e = this.#escalations.find((x) => x.id === id);
    if (!e) throw new Error(`no escalation ${id}`);
    if (e.resolvedAt) throw new Error(`escalation ${id} is already resolved`);
    e.resolvedAt = new Date(resolution.resolvedAt);
    e.changedOutcome = resolution.changedOutcome;
  }

  async listEscalations(): Promise<EscalationRecord[]> {
    return this.#escalations.map((e) => structuredClone(e));
  }

  async recordClaim(claim: ClaimRecord): Promise<void> {
    if (this.#claims.some((c) => c.id === claim.id)) throw new Error(`claim ${claim.id} already recorded`);
    const intent = this.#nodes.get(claim.intentId);
    if (!intent || intent.kind !== "intent") throw new Error(`no intent ${claim.intentId}`);
    this.#claims.push(structuredClone(claim));
  }

  async releaseClaim(id: string, release: { releasedAt: Date; reportedSuccess: boolean }): Promise<void> {
    const c = this.#claims.find((x) => x.id === id);
    if (!c) throw new Error(`no claim ${id}`);
    if (c.releasedAt) throw new Error(`claim ${id} is already released`);
    c.releasedAt = new Date(release.releasedAt);
    c.reportedSuccess = release.reportedSuccess;
  }

  async listClaims(): Promise<ClaimRecord[]> {
    return this.#claims.map((c) => structuredClone(c));
  }

  async recordOutcomes(outcomes: OutcomesRecord): Promise<void> {
    this.#outcomes.push(structuredClone(outcomes));
  }

  async listOutcomes(): Promise<OutcomesRecord[]> {
    return this.#outcomes.map((o) => structuredClone(o));
  }

  async listRuns(): Promise<RunRecord[]> {
    return this.#runs.map((r) => structuredClone(r));
  }

  async listAnchors(nodeId: string): Promise<string[]> {
    return [...(this.#anchors.get(nodeId) ?? [])];
  }

  async getNode(id: string): Promise<GraphNode | undefined> {
    const node = this.#nodes.get(id);
    return node && structuredClone(node);
  }

  async listNodes(query: { graph?: GraphName; kind?: string }): Promise<GraphNode[]> {
    return [...this.#nodes.values()]
      .filter((n) => (query.graph === undefined || n.graph === query.graph) && (query.kind === undefined || n.kind === query.kind))
      .map((n) => structuredClone(n));
  }

  async listEdges(query: EdgeQuery): Promise<GraphEdge[]> {
    return this.#edges
      .filter((e) => (query.kind === undefined || e.kind === query.kind)
        && (query.src === undefined || e.src === query.src)
        && (query.dst === undefined || e.dst === query.dst))
      .map((e) => ({ ...e }));
  }

  async listEvidence(testNode: string): Promise<Evidence[]> {
    return this.#evidence.filter((e) => e.testNode === testNode).map((e) => structuredClone(e));
  }

  async listDependencyChanges(): Promise<DependencyChange[]> {
    return this.#dependencyChanges.map((c) => structuredClone(c));
  }

  async listWaivers(jobId: string): Promise<RequirementWaiver[]> {
    return this.#waivers.filter((w) => w.jobId === jobId).map((w) => structuredClone(w));
  }
}
