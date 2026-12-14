// The gate enforces each enterprise requirement a job inherits (PRD-006, J-603; ADR-0016). For each one it runs the
// requirement's check and records the result as evidence on that job's enforcing test for the requirement, so the
// proof query (J-201, J-602) keeps the job unproven while any fails. A failure is also recorded as a finding against
// the requirement. A requirement in force with no check here fails: it is never skipped.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { GraphStore } from "../store/graph-store.ts";
import { findSecrets } from "../enterprise/secrets.ts";
import { checkInfrastructure } from "../enterprise/templates.ts";

export interface RequirementResult {
  passed: boolean;
  detail: string;
}

export interface EnforcementInput {
  jobId: string;
  /** The job's patch, as the worker returned it. */
  patch: string;
  /** Where the job's infrastructure definitions are, if it defines any. */
  infraDir?: string;
}

export interface EnforcementContext {
  commit: string;
  runLink: string;
  now: Date;
  /** ER-003's list of function URLs allowed without IAM auth. */
  publicEntrypointsFile?: string;
}

const DEFAULT_ENTRYPOINTS = new URL("../../enterprise/ER-003/public-entrypoints.json", import.meta.url);

/** ER-002: every dependency change recorded for the job was verified (J-305). */
export async function dependenciesVerified(store: GraphStore, jobId: string): Promise<RequirementResult> {
  const unverified = (await store.listDependencyChanges()).filter((c) => c.jobId === jobId && !c.verified);
  return unverified.length === 0
    ? { passed: true, detail: "every dependency change was verified" }
    : { passed: false, detail: `unverified: ${unverified.map((c) => `${c.package}@${c.version}`).join(", ")}` };
}

type Check = (store: GraphStore, input: EnforcementInput, ctx: EnforcementContext) => Promise<RequirementResult>;

const CHECKS: Record<string, Check> = {
  "ER-001": async (_s, input) => {
    const found = findSecrets(input.patch);
    return found.length === 0
      ? { passed: true, detail: "no secret in the patch" }
      : { passed: false, detail: `secrets: ${found.map((f) => `${f.kind} at ${f.file}:${f.line}`).join(", ")}` };
  },
  "ER-002": async (store, input) => dependenciesVerified(store, input.jobId),
  "ER-003": async (_s, input, ctx) => {
    if (input.infraDir === undefined) return { passed: true, detail: "the job defines no infrastructure" };
    const entrypoints = JSON.parse(readFileSync(ctx.publicEntrypointsFile ?? DEFAULT_ENTRYPOINTS, "utf8")) as string[];
    const problems = checkInfrastructure(input.infraDir, entrypoints);
    return problems.length === 0
      ? { passed: true, detail: "every template passes" }
      : { passed: false, detail: problems.map((p) => `${p.rule}: ${p.resource}`).join("; ") };
  },
};

export async function enforceRequirements(store: GraphStore, input: EnforcementInput, ctx: EnforcementContext): Promise<Record<string, RequirementResult>> {
  const results: Record<string, RequirementResult> = {};
  for (const edge of await store.listEdges({ kind: "inherits", src: input.jobId })) {
    const requirement = await store.getNode(edge.dst);
    if (!requirement || requirement.status === "superseded") continue;
    const check = CHECKS[requirement.id];
    const result = check ? await check(store, input, ctx) : { passed: false, detail: `no check is built for ${requirement.id}` };
    results[requirement.id] = result;

    const testNode = `${requirement.id}:${input.jobId}`;
    if (!(await store.getNode(testNode))) {
      await store.addNode({ id: testNode, graph: "exploration", kind: "test", title: `${requirement.id} for ${input.jobId}` });
      await store.addEdge({ src: testNode, dst: input.jobId, kind: "proves" });
      await store.addEdge({ src: testNode, dst: requirement.id, kind: "enforces" });
    }
    await store.recordEvidence({
      testNode, checkType: "static", passed: result.passed, runAt: ctx.now, commit: ctx.commit, runLink: ctx.runLink, summary: result.detail,
    });
    if (!result.passed) {
      await store.addNode({
        id: randomUUID(), graph: "exploration", kind: "finding",
        title: `${input.jobId} does not meet ${requirement.id}`,
        payload: { requirementId: requirement.id, jobId: input.jobId, detail: result.detail },
      });
    }
  }
  return results;
}
