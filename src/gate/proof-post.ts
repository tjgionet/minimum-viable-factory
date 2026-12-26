// J-142 (ADR-0045 point 7): the gate posts the proof verdict as a check named `proof` on the product commit it was read
// for. Its token is limited to the one product repository and to checks: write and contents: read; the job writer's
// tokens keep checks: read (J-106). Tests: tests/J-142/proof-post.test.ts.
import { gateAppClient, type GateAppOptions } from "./product-writer.ts";
import type { ProofVerdict } from "../proof/check.ts";
import type { ProductJob } from "../build-job/product-jobs.ts";

/** J-153: the criteria a job pursues, left out of its code's verdict: the pull request's own tests prove them. */
export function pursuedCriteria(jobs: readonly ProductJob[], job: string): Set<string> {
  const j = jobs.find((x) => x.id === job);
  if (!j) throw new Error(`${job} is not a job of this product`);
  return new Set(j.pursues ?? j.criteria.map((_, i) => `${j.id}#${i + 1}`));
}

const SHA = /^[0-9a-f]{40}$/;
const REPOSITORY = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const MAX_SUMMARY = 65535;
/** J-153: the refusal of a job's code when the tree outside its own criteria is red; not counted against the agent. */
export const PROOF_RED = "proof_red";
export const PROOF_PERMISSIONS = { checks: "write", contents: "read" } as const;

/** J-163: proof passes only when the tree is green and every criterion has one test of its own. */
export function proofPasses(v: ProofVerdict, findings: readonly string[] = []): boolean {
  return v.green && findings.length === 0;
}

/** The check run's body for a verdict on one commit. */
export function proofCheckRun(v: ProofVerdict, sha: string, findings: readonly string[] = []) {
  const n = v.summary.length;
  let summary = v.green ? "Every outcome line is met or replaced, every live criterion is proven, and no mandate is unmet or unserved."
    : v.summary.map((s) => `- ${s}`).join("\n");
  if (v.waived?.length) summary += `\n\nWaived for now:\n${v.waived.map((w) => `- ${w}`).join("\n")}`; // J-166
  // J-155, J-163: one test per criterion. A finding fails the check, and never hides a red tree.
  if (findings.length > 0) summary += `\n\nOne test per criterion (${findings.length} finding${findings.length === 1 ? "" : "s"}):\n${findings.map((f) => `- ${f}`).join("\n")}`;
  if (summary.length > MAX_SUMMARY) {
    const tail = `\n… and more; run src/proof/check-cli.ts for all ${n}.`;
    summary = summary.slice(0, MAX_SUMMARY - tail.length) + tail;
  }
  return {
    name: "proof", head_sha: sha, status: "completed", conclusion: proofPasses(v, findings) ? "success" : "failure",
    output: { title: !v.green ? `proof: ${n} item${n === 1 ? "" : "s"} not green` : findings.length > 0 ? `proof: ${findings.length} one-test-per-criterion finding${findings.length === 1 ? "" : "s"}` : "proof: green", summary },
  };
}

export type PostResult = { status: "posted"; url: string } | { status: "refused"; detail: string };

export function proofPoster(o: GateAppOptions) {
  const app = gateAppClient(o);
  return {
    async post(repository: string, sha: string, v: ProofVerdict, findings: readonly string[] = []): Promise<PostResult> {
      if (!REPOSITORY.test(repository)) throw new Error(`not a repository: ${repository}`);
      if (!SHA.test(sha)) throw new Error(`not a commit sha: ${sha}`);
      const c = await app.repositoryClient(repository, PROOF_PERMISSIONS);
      const res = await c.call("/check-runs", { method: "POST", body: proofCheckRun(v, sha, findings) });
      if (res.status === 403) {
        return { status: "refused", detail: `GitHub refused the check (403): the gate app needs checks: write on ${repository}, which only the owner can grant` };
      }
      if (!res.ok) return { status: "refused", detail: `GitHub refused the check (${res.status})` };
      return { status: "posted", url: String(((await res.json()) as { html_url?: unknown }).html_url ?? "") };
    },
  };
}
