// The file store: the factory's graph in state/ (PRD-002 J-201, PRD-004 J-401; kit E4, E12). Append-only JSON Lines,
// one file per kind of record, replayed into memory on open through the same rules the live store applies. A line
// it cannot read, or a record that breaks a rule, stops the open with the file and line: the store never guesses.
// Only code under src/store/ knows where the graph is kept.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryGraphStore } from "./memory.ts";
import type {
  ClaimRecord, DependencyChange, EdgeQuery, EscalationRecord, OutcomesRecord, RunRecord, Evidence, GraphEdge, GraphName, GraphNode, GraphStore, NewNode, NodeStatus, RequirementWaiver,
} from "./graph-store.ts";

/** The state directory of a repository checkout. */
export function stateDir(repoRoot: string): string {
  return join(repoRoot, "state");
}

type Op =
  | { op: "node"; node: NewNode }
  | { op: "status"; id: string; status: NodeStatus }
  | { op: "edge"; edge: GraphEdge }
  | { op: "evidence"; evidence: Evidence }
  | { op: "waiver"; waiver: RequirementWaiver }
  | { op: "dependency"; change: DependencyChange }
  | { op: "anchor"; nodeId: string; assetRef: string }
  | { op: "run"; run: RunRecord }
  | { op: "outcomes"; outcomes: OutcomesRecord }
  | { op: "claim"; claim: ClaimRecord }
  | { op: "release-claim"; id: string; releasedAt: Date; reportedSuccess: boolean }
  | { op: "escalation"; escalation: EscalationRecord }
  | { op: "resolve-escalation"; id: string; resolvedAt: Date; changedOutcome: boolean };

// Replay order: nodes (and their status changes) first, so every other record can refer to them.
const FILES = ["nodes.jsonl", "edges.jsonl", "anchors.jsonl", "evidence.jsonl", "waivers.jsonl", "dependency-changes.jsonl", "runs.jsonl", "escalations.jsonl", "claims.jsonl", "outcomes.jsonl"] as const;
type File = (typeof FILES)[number];
const DATE_FIELDS = new Set(["runAt", "expiresAt", "recordedAt", "startedAt", "endedAt", "deadline", "openedAt", "resolvedAt", "claimedAt", "leaseUntil", "releasedAt", "computedAt", "periodStart", "periodEnd"]);

export class FileGraphStore implements GraphStore {
  readonly #dir: string;
  readonly #mem = new MemoryGraphStore();

  private constructor(dir: string) {
    this.#dir = dir;
  }

  static async open(dir: string): Promise<FileGraphStore> {
    mkdirSync(dir, { recursive: true });
    const store = new FileGraphStore(dir);
    for (const file of FILES) {
      const path = join(dir, file);
      if (!existsSync(path)) continue;
      const lines = readFileSync(path, "utf8").split("\n");
      for (const [i, line] of lines.entries()) {
        if (line.trim() === "") continue;
        try {
          await store.#apply(JSON.parse(line, (k, v) => (DATE_FIELDS.has(k) && typeof v === "string" ? new Date(v) : v)) as Op);
        } catch (err) {
          throw new Error(`${file}:${i + 1}: ${(err as Error).message}`);
        }
      }
    }
    return store;
  }

  async #apply(op: Op): Promise<void> {
    switch (op.op) {
      case "node": return this.#mem.addNode(op.node);
      case "status": return this.#mem.setStatus(op.id, op.status);
      case "edge": return this.#mem.addEdge(op.edge);
      case "evidence": return this.#mem.recordEvidence(op.evidence);
      case "waiver": return this.#mem.addWaiver(op.waiver);
      case "dependency": return this.#mem.recordDependencyChange(op.change);
      case "anchor": return this.#mem.addAnchor(op.nodeId, op.assetRef);
      case "run": return this.#mem.recordRun(op.run);
      case "outcomes": return this.#mem.recordOutcomes(op.outcomes);
      case "claim": return this.#mem.recordClaim(op.claim);
      case "release-claim": return this.#mem.releaseClaim(op.id, { releasedAt: op.releasedAt, reportedSuccess: op.reportedSuccess });
      case "escalation": return this.#mem.recordEscalation(op.escalation);
      case "resolve-escalation": return this.#mem.resolveEscalation(op.id, { resolvedAt: op.resolvedAt, changedOutcome: op.changedOutcome });
      default: throw new Error(`unknown record ${JSON.stringify(op)}`);
    }
  }

  /** Applies the op in memory first, so a write that breaks a rule is never persisted. */
  async #write(file: File, op: Op): Promise<void> {
    await this.#apply(op);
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
