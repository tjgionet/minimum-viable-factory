// The file store: the factory's graph in state/ (PRD-002 J-201, PRD-004 J-401; kit E4, E12). Append-only JSON Lines,
// one file per kind of record, replayed into memory on open through the same rules the live store applies
// (src/store/records.ts). A line it cannot read, or a record that breaks a rule, stops the open with the file and
// line: the store never guesses. Only code under src/store/ knows where the graph is kept.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryGraphStore } from "./memory.ts";
import { applyRecord, replayState, type StateFile, type StateRecord } from "./records.ts";
import type {
  ClaimRecord, DependencyChange, EdgeQuery, EscalationRecord, OutcomesRecord, RunRecord, Evidence, GraphEdge, GraphName, GraphNode, GraphStore, NewNode, NodeStatus, RequirementWaiver,
} from "./graph-store.ts";

/** The state directory of a repository checkout. */
export function stateDir(repoRoot: string): string {
  return join(repoRoot, "state");
}

type Op = StateRecord;
type File = StateFile;

export class FileGraphStore implements GraphStore {
  readonly #dir: string;
  readonly #mem: MemoryGraphStore;

  private constructor(dir: string, mem: MemoryGraphStore) {
    this.#dir = dir;
    this.#mem = mem;
  }

  static async open(dir: string): Promise<FileGraphStore> {
    mkdirSync(dir, { recursive: true });
    const mem = await replayState((file) => {
      const path = join(dir, file);
      return existsSync(path) ? readFileSync(path, "utf8") : undefined;
    });
    return new FileGraphStore(dir, mem);
  }

  /** Applies the op in memory first, so a write that breaks a rule is never persisted. */
  async #write(file: File, op: Op): Promise<void> {
    await applyRecord(this.#mem, op);
    appendFileSync(join(this.#dir, file), JSON.stringify(op) + "\n");
  }

  addNode(node: NewNode) { return this.#write("nodes.jsonl", { op: "node", node: { ...node, status: node.status ?? "open" } }); }
  setStatus(id: string, status: NodeStatus) { return this.#write("nodes.jsonl", { op: "status", id, status }); }
  addEdge(edge: GraphEdge) { return this.#write("edges.jsonl", { op: "edge", edge }); }
  recordEvidence(evidence: Evidence) { return this.#write("evidence.jsonl", { op: "evidence", evidence }); }
  addWaiver(waiver: RequirementWaiver) { return this.#write("waivers.jsonl", { op: "waiver", waiver }); }
  recordDependencyChange(change: DependencyChange) { return this.#write("dependency-changes.jsonl", { op: "dependency", change }); }
  recordRun(run: RunRecord) { return this.#write("runs.jsonl", { op: "run", run }); }
  recordOutcomes(outcomes: OutcomesRecord) { return this.#write("outcomes.jsonl", { op: "outcomes", outcomes }); }
  recordClaim(claim: ClaimRecord) { return this.#write("claims.jsonl", { op: "claim", claim }); }
  releaseClaim(id: string, r: { releasedAt: Date; reportedSuccess: boolean }) {
    return this.#write("claims.jsonl", { op: "release-claim", id, releasedAt: r.releasedAt, reportedSuccess: r.reportedSuccess });
  }
  recordEscalation(escalation: EscalationRecord) { return this.#write("escalations.jsonl", { op: "escalation", escalation }); }
  resolveEscalation(id: string, r: { resolvedAt: Date; changedOutcome: boolean }) {
    return this.#write("escalations.jsonl", { op: "resolve-escalation", id, resolvedAt: r.resolvedAt, changedOutcome: r.changedOutcome });
  }
  async addAnchor(nodeId: string, assetRef: string) {
    if ((await this.#mem.listAnchors(nodeId)).includes(assetRef)) return;
    return this.#write("anchors.jsonl", { op: "anchor", nodeId, assetRef });
  }

  getNode(id: string): Promise<GraphNode | undefined> { return this.#mem.getNode(id); }
  listNodes(query: { graph?: GraphName; kind?: string }) { return this.#mem.listNodes(query); }
  listEdges(query: EdgeQuery) { return this.#mem.listEdges(query); }
  listEvidence(testNode: string) { return this.#mem.listEvidence(testNode); }
  listWaivers(jobId: string) { return this.#mem.listWaivers(jobId); }
  listDependencyChanges() { return this.#mem.listDependencyChanges(); }
  listAnchors(nodeId: string) { return this.#mem.listAnchors(nodeId); }
  listRuns() { return this.#mem.listRuns(); }
  listEscalations() { return this.#mem.listEscalations(); }
  listClaims() { return this.#mem.listClaims(); }
  listOutcomes() { return this.#mem.listOutcomes(); }
}
