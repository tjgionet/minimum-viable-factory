// J-107 (ADR-0029): an agent's version, computed by code. It is the SHA-256 of the agent's role, its pinned model, its
// instructions and its tool definitions, so any change to one of them is a new version. The gate computes it itself
// from the role and the model (roleVersion), since it runs the same code at the same commit as the agent; it never
// takes a version from an agent. Tests: tests/J-107/agent-version.test.ts.
import { createHash } from "node:crypto";
import { FILES_TOOL, IMPLEMENTER_INSTRUCTIONS, TEST_WRITER_INSTRUCTIONS } from "../build-job/build-job.ts";
import { REVIEWER_INSTRUCTIONS } from "../reviewer/reviewer.ts";
import { REVISER_INSTRUCTIONS } from "../product-owner/revise.ts";
import { PRODUCT_OWNER_INSTRUCTIONS } from "../product-owner/product-owner.ts";

export const AGENT_ROLES = ["product-owner", "reviewer", "reviser", "test-writer", "implementer"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

/** The version of an agent: SHA-256, in hex, of its parts as one JSON array, so no part can run into the next. */
export function agentVersion(a: { role: string; modelId: string; instructions: string; tool?: unknown }): string {
  return createHash("sha256").update(JSON.stringify([a.role, a.modelId, a.instructions, a.tool ?? null]), "utf8").digest("hex");
}

const OWN: Record<AgentRole, { instructions: string; tool?: unknown }> = {
  "product-owner": { instructions: PRODUCT_OWNER_INSTRUCTIONS },
  reviewer: { instructions: REVIEWER_INSTRUCTIONS },
  reviser: { instructions: REVISER_INSTRUCTIONS },
  "test-writer": { instructions: TEST_WRITER_INSTRUCTIONS, tool: FILES_TOOL },
  implementer: { instructions: IMPLEMENTER_INSTRUCTIONS, tool: FILES_TOOL },
};

export const isAgentRole = (r: unknown): r is AgentRole => typeof r === "string" && (AGENT_ROLES as readonly string[]).includes(r);

/** The version of one of the factory's agents, from its own instructions and tool in this code, on the given model. */
export function roleVersion(role: AgentRole, modelId: string): string {
  if (!isAgentRole(role)) throw new Error(`${JSON.stringify(role)} is not one of the factory's agents`);
  if (typeof modelId !== "string" || modelId.trim() === "") throw new Error("an agent's version needs its model ID");
  return agentVersion({ role, modelId, ...OWN[role] });
}
