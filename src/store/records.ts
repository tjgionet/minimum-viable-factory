// The state records: the factory's graph as append-only JSON Lines in state/, one file per kind of record (PRD-002
// J-201, PRD-004 J-401). Replaying them applies each record through the same rules the live store applies. A line
// that cannot be read, or a record that breaks a rule, stops the replay with the file and line: the store never
// guesses. No file access here: the caller reads each file (from disk in file.ts, from GitHub for the console, J-705).
import { MemoryGraphStore } from "./memory.ts";
import type {
  ClaimRecord, DependencyChange, EscalationRecord, OutcomesRecord, RunRecord, Evidence, GraphEdge, GraphStore, NewNode, NodeStatus, RequirementWaiver,
} from "./graph-store.ts";

export type StateRecord =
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

/** The state files, in replay order: nodes (and their status changes) first, so every other record can refer to them. */
export const STATE_FILES = ["nodes.jsonl", "edges.jsonl", "anchors.jsonl", "evidence.jsonl", "waivers.jsonl", "dependency-changes.jsonl", "runs.jsonl", "escalations.jsonl", "claims.jsonl", "outcomes.jsonl"] as const;
export type StateFile = (typeof STATE_FILES)[number];

const DATE_FIELDS = new Set(["runAt", "expiresAt", "recordedAt", "startedAt", "endedAt", "deadline", "openedAt", "resolvedAt", "claimedAt", "leaseUntil", "releasedAt", "computedAt", "periodStart", "periodEnd"]);

export function isStateFile(name: unknown): name is StateFile {
  return typeof name === "string" && (STATE_FILES as readonly string[]).includes(name);
}

/** One line of a state file, with its dates revived. */
export function parseRecord(line: string): StateRecord {
  return JSON.parse(line, (k, v) => (DATE_FIELDS.has(k) && typeof v === "string" ? new Date(v) : v)) as StateRecord;
}

/** Applies one record to a store, through the store's own rules. */
export async function applyRecord(store: GraphStore, op: StateRecord): Promise<void> {
  switch (op.op) {
    case "node": return store.addNode(op.node);
    case "status": return store.setStatus(op.id, op.status);
    case "edge": return store.addEdge(op.edge);
    case "evidence": return store.recordEvidence(op.evidence);
    case "waiver": return store.addWaiver(op.waiver);
    case "dependency": return store.recordDependencyChange(op.change);
    case "anchor": return store.addAnchor(op.nodeId, op.assetRef);
    case "run": return store.recordRun(op.run);
    case "outcomes": return store.recordOutcomes(op.outcomes);
    case "claim": return store.recordClaim(op.claim);
    case "release-claim": return store.releaseClaim(op.id, { releasedAt: op.releasedAt, reportedSuccess: op.reportedSuccess });
    case "escalation": return store.recordEscalation(op.escalation);
    case "resolve-escalation": return store.resolveEscalation(op.id, { resolvedAt: op.resolvedAt, changedOutcome: op.changedOutcome });
    default: throw new Error(`unknown record ${JSON.stringify(op)}`);
  }
}

/** The state file a record is appended to. */
export function fileOf(op: StateRecord): StateFile {
  switch (op.op) {
    case "node": case "status": return "nodes.jsonl";
    case "edge": return "edges.jsonl";
    case "evidence": return "evidence.jsonl";
    case "waiver": return "waivers.jsonl";
    case "dependency": return "dependency-changes.jsonl";
    case "anchor": return "anchors.jsonl";
    case "run": return "runs.jsonl";
    case "outcomes": return "outcomes.jsonl";
    case "claim": case "release-claim": return "claims.jsonl";
    case "escalation": case "resolve-escalation": return "escalations.jsonl";
    default: throw new Error(`unknown record ${JSON.stringify(op)}`);
  }
}

export type ReadState = (file: StateFile) => Promise<string | undefined> | string | undefined;

/**
 * Replays every state file into a store that may already hold nodes (a product's jobs, read from its graph). Each
 * record goes through `admit` first, which throws to refuse it, then through the store's own rules.
 */
export async function replayInto(store: GraphStore, read: ReadState, admit?: (op: StateRecord) => Promise<void> | void): Promise<void> {
  const texts = await Promise.all(STATE_FILES.map(async (file) => [file, await read(file)] as const));
  for (const [file, text] of texts) {
    if (text === undefined) continue;
    for (const [i, line] of text.split("\n").entries()) {
      if (line.trim() === "") continue;
      try {
        const op = parseRecord(line);
        if (admit) await admit(op);
        await applyRecord(store, op);
      } catch (err) {
        throw new Error(`${file}:${i + 1}: ${(err as Error).message}`);
      }
    }
  }
}

/** Replays every state file into an in-memory store. read returns a file's text, or undefined if there is none. */
export async function replayState(read: ReadState): Promise<MemoryGraphStore> {
  const store = new MemoryGraphStore();
  await replayInto(store, read);
  return store;
}
