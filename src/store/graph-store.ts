// The graph store interface (kit SPEC section 2, schema.sql). Every read and write of the factory's graph goes
// through it; only a store's implementation, under src/store/, knows where the graph is kept (PRD-001, J-201).
// Ids are opaque strings. Evidence is append-only: a newer record replaces an older one only in what
// the queries read, never by editing it.

export type GraphName = "prd" | "adr" | "exploration" | "enterprise";
export type NodeStatus = "open" | "proven" | "failed" | "superseded";

export type EdgeKind =
  | "spawns" | "proves" | "requires" | "constrains" | "challenges" | "supersedes" | "derived_from"
  // "inherits" is retired (J-161, J-162; kit 0.20.0): nothing writes or reads it; the kind stays so old records load.
  | "yields" | "uses" | "triggers" | "variant_of" | "inherits"
  // J-135 (ADR-0045, kit 0.12.0): a job pursues criteria; a criterion serves its source; a line is part of an outcome.
  | "pursues" | "serves" | "part_of";

export type CheckType =
  | "unit" | "integration" | "e2e" | "reproduction" | "mutation" | "static"
  | "type_check" | "fuzz" | "review" | "coverage" | "stub_scan" | "human";

export interface GraphNode {
  id: string;
  graph: GraphName;
  kind: string;
  status: NodeStatus;
  title?: string;
  payload?: Record<string, unknown>;
}

/** A node as written: status defaults to "open". */
export type NewNode = Omit<GraphNode, "status"> & { status?: NodeStatus };

export interface GraphEdge {
  src: string;
  dst: string;
  kind: EdgeKind;
}

/** One run of one test for one check type. */
export interface Evidence {
  testNode: string;
  checkType: CheckType;
  runAt: Date;
  passed: boolean;
  /** The commit the check ran on. Every record the gate writes has one. */
  commit?: string;
  /** The CI run that produced the record. Every record the gate writes has one. */
  runLink?: string;
  artifact?: string;
  summary?: string;
  /** J-133 (ADR-0042 point 1): the criteria the file's tests named at the commit; integration records only. */
  criteria?: string[];
  /** J-134: each test that names a criterion, with its own result at the run; integration records only. */
  tests?: { name: string; criteria: string[]; passed: boolean }[];
}

/** One result of a dependency check (ADR-0009). */
export interface DependencyCheck {
  check: string;
  passed: boolean;
  detail: string;
}

/** A dependency a job asked for, and the checks that verified or refused it (kit dependency_changes, H4). */
export interface DependencyChange {
  jobId: string;
  ecosystem: "npm";
  package: string;
  version: string;
  change: "add" | "upgrade";
  why: string;
  verified: boolean;
  checks: DependencyCheck[];
  recordedAt: Date;
}

/** A run's caps (ADR-0012 rule 6). */
export interface RunCaps {
  calls: number;
  tokens: number;
  /** Only on records from before J-194, when a run had a cap in dollars. */
  costUsd?: number;
  deadline: Date;
}

export interface RunUsage {
  calls: number;
  tokens: number;
  costUsd: number;
  /** Tokens read from the prompt cache, present once a call read from it (ADR-0034); counted in tokens too. */
  cacheReadTokens?: number;
  /** Calls that failed with no usage reported, such as a timeout: their cost is unknown (kit E12). */
  unpricedCalls?: number;
}

/** How a run ended, and why (kit budgets table and run endings, E7). */
export interface RunRecord {
  runId: string;
  startedAt: Date;
  endedAt: Date;
  endedBy: "frontier-empty" | "cap" | "no-progress" | "error";
  /** "budget": the next call did not fit the project's month (J-194, ADR-0051). "cost" is only on records from before it. */
  cap?: "calls" | "tokens" | "cost" | "deadline" | "budget";
  /** The most the call that did not fit could have cost, in dollars. */
  needsUsd?: number;
  /** Its calls are counted in the table of the project's month (src/run/chat-spend.ts), so its cost here is not added again. */
  counted?: true;
  /** The intent the run was on, or about to dispatch, when it stopped. */
  intentId?: string;
  usage: RunUsage;
  caps: RunCaps;
  error?: string;
  /** J-403 (ADR-0008): each intent's trace, in the order the run first called the model for it. */
  traces?: IntentTrace[];
}

/** J-403: one call of an agent's trace: a model call, or a tool call the harness answered. Hashes are SHA-256 hex. */
export interface TraceCall { tool: string; inputSha?: string; outputSha?: string; costUsd?: number; finishedAt?: string }

/** J-403: what an intent's agent was given (its brief, by hash) and every call it made; the gate sets agentVersion. */
export interface IntentTrace { intentId: string; briefSha?: string; modelId?: string; agentVersion?: string; calls: TraceCall[]; truncated?: true }

/** An escalation to a person (kit escalations table; SPEC section 8, E13). */
export interface EscalationRecord {
  id: string;
  trigger: string;
  jobId?: string;
  intentId?: string;
  summary: string;
  evidence: string[];
  decision: string;
  openedAt: Date;
  /** The issue that lists open escalations, once it exists. */
  issueNumber?: number;
  resolvedAt?: Date;
  /** Did the person change what would have happened? */
  changedOutcome?: boolean;
}

/** A worker's claim on one intent (kit claims table). Live while unreleased and before its lease ends. */
export interface ClaimRecord {
  id: string;
  intentId: string;
  workerId: string;
  claimedAt: Date;
  leaseUntil: Date;
  releasedAt?: Date;
  /** The worker's own report, kept to check against proof (WO4). */
  reportedSuccess?: boolean;
}

/** One computed workflow outcome (kit SPEC section 14). A null value means it has no value in the period. */
export interface OutcomeValue {
  outcome: string;
  measure: string;
  value: number | null;
}

/** The workflow outcomes a run computed over a period (PRD-001, J-502). */
export interface OutcomesRecord {
  computedAt: Date;
  periodStart: Date;
  periodEnd: Date;
  values: OutcomeValue[];
}

export interface EdgeQuery {
  kind?: EdgeKind;
  src?: string;
  dst?: string;
}

export interface GraphStore {
  addNode(node: NewNode): Promise<void>;
  setStatus(id: string, status: NodeStatus): Promise<void>;
  addEdge(edge: GraphEdge): Promise<void>;
  recordEvidence(evidence: Evidence): Promise<void>;
  recordDependencyChange(change: DependencyChange): Promise<void>;
  recordRun(run: RunRecord): Promise<void>;
  recordOutcomes(outcomes: OutcomesRecord): Promise<void>;
  recordClaim(claim: ClaimRecord): Promise<void>;
  releaseClaim(id: string, release: { releasedAt: Date; reportedSuccess: boolean }): Promise<void>;
  recordEscalation(escalation: EscalationRecord): Promise<void>;
  resolveEscalation(id: string, resolution: { resolvedAt: Date; changedOutcome: boolean }): Promise<void>;
  /** Ties a node to a file, module, service, or route it concerns (kit anchors). */
  addAnchor(nodeId: string, assetRef: string): Promise<void>;

  getNode(id: string): Promise<GraphNode | undefined>;
  listNodes(query: { graph?: GraphName; kind?: string }): Promise<GraphNode[]>;
  listEdges(query: EdgeQuery): Promise<GraphEdge[]>;
  listEvidence(testNode: string): Promise<Evidence[]>;
  listDependencyChanges(): Promise<DependencyChange[]>;
  listAnchors(nodeId: string): Promise<string[]>;
  listRuns(): Promise<RunRecord[]>;
  listOutcomes(): Promise<OutcomesRecord[]>;
  listClaims(): Promise<ClaimRecord[]>;
  listEscalations(): Promise<EscalationRecord[]>;
}
