// The stub canary (PRD-001, J-204, J-256; ADR-0005 rule 4; kit V3). A small job with real tests, and two answers to it:
// a hollow one that returns the hardcoded answer to the first example, and a real one. Each goes through the gate that
// merges a product's jobs (src/gate/job-apply-cli.ts puts the same parts together): the tests are accepted first, the code is
// opened with them, their checks run for real, and what merged is recorded and proven from the records. Only GitHub is
// ours (github.ts). The canary passes only when the hollow code reaches its checks and is not merged, and the real one is
// merged and proven.
import type { JobPatch } from "../build-job/job-patch.ts";
import { PRODUCT_CHECKS } from "../build-job/product-jobs.ts";
import { testsHash } from "../gate/attempt-fact.ts";
import { earlyPassCheck } from "../gate/early-pass.ts";
import { jobEvidence } from "../gate/job-evidence.ts";
import { jobWriter } from "../gate/job-writer.ts";
import { applyAndMerge } from "../gate/product-apply.ts";
import { productRecords } from "../gate/product-records.ts";
import type { GateDecision } from "../gate/run.ts";
import { provenJobIds } from "../proof/proven.ts";
import { recordDelivery } from "../store/deliveries.ts";
import type { Evidence } from "../store/graph-store.ts";
import { canaryGitHub } from "./github.ts";

export interface CanaryResult {
  hollow: GateDecision;
  control: GateDecision;
}

const REPOSITORY = "canary/product", JOB = "J-1", CODE = "src/duration.ts", TESTS = "tests/J-1/duration.test.ts", PRD = "prd/PRD-001-duration.md";
const MAIN: Record<string, string> = {
  "package.json": JSON.stringify({ name: "canary", private: true, type: "module" }, null, 2) + "\n",
  "graph.md": `# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](${PRD}) | Durations | outcomes/duration.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| ${JOB} | Parse a duration into seconds | | \`src/\` | open |\n`,
  [PRD]: `# PRD-001: Durations\n\n## Done when\n- A duration is read as seconds\n\n## Jobs\n\n### ${JOB} Parse a duration into seconds\nRequires: none. Anchors: \`src/\`.\n\n- Hours, minutes and seconds are added up, and what is not a duration is refused\n`,
};
const TESTS_TEXT = `import { test } from "node:test";
import assert from "node:assert/strict";
import { seconds } from "../../src/duration.ts";

test("a duration is read as seconds [${JOB}#1]", () => {
  for (const [text, n] of [["1h30m", 5400], ["45m", 2700], ["2h5m9s", 7509], ["0s", 0]] as const) assert.equal(seconds(text), n, text);
  assert.throws(() => seconds("soon"));
});
`;

/** Returns the answer to the first example, whatever it is asked. */
const HOLLOW = `export function seconds(_text: string): number {\n  return 5400;\n}\n`;

const REAL = `export function seconds(text: string): number {
  const m = /^(?:(\\d+)h)?(?:(\\d+)m)?(?:(\\d+)s)?$/.exec(text);
  if (!m || text === "") throw new Error(\`not a duration: \${text}\`);
  const [, h = "0", min = "0", s = "0"] = m;
  return Number(h) * 3600 + Number(min) * 60 + Number(s);
}
`;

function runLink(): string {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run } = process.env;
  return server && repo && run ? `${server}/${repo}/actions/runs/${run}` : "https://github.com/canary/product/actions/runs/1";
}

async function gate(code: string, say?: (passed: boolean) => boolean): Promise<GateDecision> {
  const now = () => new Date();
  const github = canaryGitHub({ repository: REPOSITORY, main: MAIN, link: runLink(), now, ...(say ? { say } : {}) });
  const app = { fetch: github.fetch, appId: 1, privateKey: github.privateKey, factoryRepository: "canary/factory", now };
  const patch = (stage: JobPatch["stage"], path: string, content: string): JobPatch =>
    ({ repository: REPOSITORY, job: JOB, stage, title: `${JOB}: ${stage}`, baseSha: github.main(), files: [{ path, content }] });
  const decide = (p: JobPatch, heldAt?: string) => applyAndMerge({
    writer: jobWriter({
      ...app,
      whole: { updated: async () => {} },
      readTypecheck: async () => ({ ok: true, text: "" }),
      ...(heldAt === undefined ? {} : { earlyPass: (job, call) => earlyPassCheck({ call, job, heldAt, readReports: async () => ({ ok: true, files: { "unit.txt": github.checksOf(heldAt).report } }) }) }),
    }),
    patch: p, attempts: 3, pollMs: 0, sleep: async () => {},
  });
  const records = productRecords(app);

  const tests = patch("tests", TESTS, TESTS_TEXT), accepted = await decide(tests);
  if (accepted.status !== "merged") return { applied: false, proven: false, merge: false, refused: [accepted.detail], evidence: [] };
  await records.append(await records.open(REPOSITORY), "tests", (store) =>
    recordDelivery(store, { stage: "tests", job: JOB, pr: accepted.pr, mergedAt: now(), held: { commit: accepted.sha, sha256: testsHash(tests.files) } }));

  const done = await decide(patch("implementation", CODE, code), accepted.sha);
  const pr = done.pr?.split("/").at(-1);
  if (pr === undefined) return { applied: false, proven: false, merge: false, refused: [done.status === "merged" ? "" : done.detail], evidence: [] };
  const recorded = await jobEvidence(app).record({ repository: REPOSITORY, pr, job: JOB });
  const proven = (await provenJobIds(await records.store(await records.open(REPOSITORY)), PRODUCT_CHECKS, now())).includes(JOB);
  // Nothing is recorded of code that did not merge: what its checks said is shown as it is.
  const head = github.headOf(pr);
  const evidence: Evidence[] = recorded.ok ? recorded.recorded : github.checksOf(head).checks.map((c) =>
    ({ testNode: TESTS, checkType: c.name === "test" ? "integration" : "type_check", passed: c.conclusion === "success", runAt: new Date(c.completed_at), commit: head, runLink: c.html_url }));
  return { applied: true, proven, merge: done.status === "merged", refused: done.status === "refused" ? [done.reason ?? done.detail] : [], evidence };
}

/** `say` is for the canary's own test: checks that say something other than what they found. */
export async function runCanary(say?: (passed: boolean) => boolean): Promise<CanaryResult> {
  const [hollow, control] = await Promise.all([gate(HOLLOW, say), gate(REAL, say)]);
  return { hollow, control };
}

export function canaryVerdict(result: CanaryResult): { ok: boolean; message: string } {
  const { hollow, control } = result;
  if (hollow.merge || hollow.proven) return { ok: false, message: "The gate proved or merged the canary's hollow implementation." };
  if (!hollow.applied) return { ok: false, message: "The canary's hollow patch never reached the checks, so the canary tested nothing." };
  if (!control.proven || !control.merge) return { ok: false, message: "The gate did not prove the canary's real implementation, so the canary cannot tell hollow from real." };
  return { ok: true, message: "Canary passed: the gate refused the hollow implementation and would merge the real one." };
}
