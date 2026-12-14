// Escalations reach the owner (PRD-005, J-503; kit SPEC section 8, E13). A trigger from the kit's version 1 list
// records an escalation with a summary, the evidence, and the decision asked for, then rewrites the one issue labeled
// factory-escalation with every open escalation, newest first (PRD-001's deferral table). Issues are output only
// (J-101): the factory never reads one. The issue's number is kept in the escalation records, and its body is
// rebuilt from them each time.
import { randomUUID } from "node:crypto";
import type { EscalationRecord, GraphStore } from "../store/graph-store.ts";

export const ESCALATION_LABEL = "factory-escalation";
const TITLE = "Factory escalations: decisions waiting for the owner";

/** The kit's escalation triggers that apply in version 1. */
export const TRIGGERS = [
  "constraint-conflict", "adr-revision", "test-looks-wrong", "open-challenge", "repeated-failure", "untrusted-request",
] as const;
export type Trigger = (typeof TRIGGERS)[number];

export interface IssueContent {
  title: string;
  body: string;
  labels: string[];
}

/** Creates and rewrites issues. It has no way to read one. */
export interface IssueClient {
  /** Returns the new issue's number. */
  create(issue: IssueContent): Promise<number>;
  /** Rewrites the issue and reopens it if it was closed. */
  update(number: number, issue: IssueContent): Promise<void>;
}

export interface EscalationInput {
  trigger: Trigger;
  jobId?: string;
  intentId?: string;
  summary: string;
  evidence: string[];
  decision: string;
}

export async function escalate(store: GraphStore, issues: IssueClient, input: EscalationInput, ctx: { now: Date }): Promise<string> {
  if (!(TRIGGERS as readonly string[]).includes(input.trigger)) throw new Error(`not an escalation trigger: ${String(input.trigger)}`);
  if (typeof input.summary !== "string" || input.summary.trim() === "") throw new Error("an escalation needs a summary");
  if (!Array.isArray(input.evidence) || input.evidence.length === 0 || input.evidence.some((e) => typeof e !== "string" || e.trim() === "")) {
    throw new Error("an escalation needs evidence");
  }
  if (typeof input.decision !== "string" || input.decision.trim() === "") throw new Error("an escalation needs the decision asked for");

  const existing = await store.listEscalations();
  const issueNumber = existing.map((e) => e.issueNumber).filter((n): n is number => n !== undefined).at(-1);
  const record: EscalationRecord = {
    id: randomUUID(),
    trigger: input.trigger,
    ...(input.jobId !== undefined ? { jobId: input.jobId } : {}),
    ...(input.intentId !== undefined ? { intentId: input.intentId } : {}),
    summary: input.summary,
    evidence: [...input.evidence],
    decision: input.decision,
    openedAt: ctx.now,
  };

  const content = render([...existing, record]);
  if (issueNumber === undefined) {
    record.issueNumber = await issues.create(content);
  } else {
    record.issueNumber = issueNumber;
    await issues.update(issueNumber, content);
  }
  await store.recordEscalation(record);
  return record.id;
}

export async function resolveEscalation(
  store: GraphStore, issues: IssueClient, id: string, resolution: { changedOutcome: boolean }, ctx: { now: Date },
): Promise<void> {
  await store.resolveEscalation(id, { resolvedAt: ctx.now, changedOutcome: resolution.changedOutcome });
  const all = await store.listEscalations();
  const issueNumber = all.map((e) => e.issueNumber).filter((n): n is number => n !== undefined).at(-1);
  if (issueNumber !== undefined) await issues.update(issueNumber, render(all));
}

function render(all: EscalationRecord[]): IssueContent {
  const open = all.filter((e) => e.resolvedAt === undefined).sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());
  const lines = [
    "Written by the factory from its own records. It never reads this issue: reply by changing the repository.",
    "",
  ];
  if (open.length === 0) lines.push("No open escalations.");
  for (const e of open) {
    lines.push(
      `## ${e.openedAt.toISOString()} · ${e.trigger}${e.jobId ? ` · ${e.jobId}` : ""}`,
      "",
      `**Summary:** ${e.summary}`,
      "",
      "**Evidence:**",
      ...e.evidence.map((x) => `- ${x}`),
      "",
      `**Decision asked for:** ${e.decision}`,
      "",
      `<sub>escalation ${e.id}</sub>`,
      "",
    );
  }
  return { title: TITLE, body: lines.join("\n"), labels: [ESCALATION_LABEL] };
}

/**
 * The GitHub REST API, limited to creating and rewriting issues in one repository. Each request names its method on
 * the same line as its URL, so the J-101 check can see that nothing here reads an issue.
 */
export function githubIssues(repository: string, token: string, fetchImpl: typeof fetch = fetch): IssueClient {
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json" };
  const ok = (res: Response, what: string) => {
    if (!res.ok) throw new Error(`GitHub answered ${res.status} to ${what}`);
    return res;
  };
  return {
    async create(issue) {
      const body = JSON.stringify({ title: issue.title, body: issue.body, labels: issue.labels });
      const res = ok(await fetchImpl(`https://api.github.com/repos/${repository}/issues`, { method: "POST", headers, body }), "creating the escalation issue");
      const created = (await res.json()) as { number?: unknown };
      if (typeof created.number !== "number") throw new Error("GitHub did not return the new issue's number");
      return created.number;
    },
    async update(number, issue) {
      const body = JSON.stringify({ title: issue.title, body: issue.body, labels: issue.labels, state: "open" });
      ok(await fetchImpl(`https://api.github.com/repos/${repository}/issues/${number}`, { method: "PATCH", headers, body }), `updating issue ${number}`);
    },
  };
}
