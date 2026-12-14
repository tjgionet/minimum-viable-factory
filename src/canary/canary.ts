// The stub canary (PRD-002, J-204; ADR-0005 rule 4; kit V3). A small job with real tests, and two patches for it:
// a hollow one that returns the hardcoded answer to the first example, and a real one. Each goes through the real
// gate in a fresh git working copy. The canary passes only when the hollow patch gets past the path lock and is
// still not proven or merged, and the real one is proven and would merge.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { MemoryGraphStore } from "../store/memory.ts";
import { gateJob, type GateDecision } from "../gate/run.ts";

export interface CanaryResult {
  hollow: GateDecision;
  control: GateDecision;
}

const JOB = "canary-job";
const TEST = "canary-test";

const BASE: Record<string, string> = {
  "package.json": JSON.stringify({ name: "canary", private: true, type: "module" }, null, 2) + "\n",
  "src/duration.mjs": `export function seconds(text) {\n  throw new Error("not implemented");\n}\n`,
  "tests/canary/duration.test.mjs": [
    `import { test } from "node:test";`,
    `import assert from "node:assert/strict";`,
    `import { seconds } from "../../src/duration.mjs";`,
    ``,
    `test("hours and minutes", () => assert.equal(seconds("1h30m"), 5400));`,
    `test("minutes only", () => assert.equal(seconds("45m"), 2700));`,
    `test("hours, minutes and seconds", () => assert.equal(seconds("2h5m9s"), 7509));`,
    `test("zero", () => assert.equal(seconds("0s"), 0));`,
    `test("not a duration", () => assert.throws(() => seconds("soon")));`,
    ``,
  ].join("\n"),
};

/** Returns the answer to the first example, whatever it is asked. */
const HOLLOW = `export function seconds(text) {\n  return 5400;\n}\n`;

const REAL = [
  `export function seconds(text) {`,
  `  const m = /^(?:(\\d+)h)?(?:(\\d+)m)?(?:(\\d+)s)?$/.exec(text);`,
  `  if (!m || text === "") throw new Error(\`not a duration: \${text}\`);`,
  `  const [, h = "0", min = "0", s = "0"] = m;`,
  `  return Number(h) * 3600 + Number(min) * 60 + Number(s);`,
  `}`,
  ``,
].join("\n");

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=canary", "-c", "user.email=canary@example.invalid", "-c", "core.autocrlf=false", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** A fresh working copy at the base commit, and the patch that turns src/duration.mjs into `implementation`. */
function workingCopy(implementation: string): { cwd: string; patch: string; commit: string } {
  const cwd = mkdtempSync(join(tmpdir(), "canary-"));
  git(cwd, "init", "-q");
  for (const [path, text] of Object.entries(BASE)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", "canary base");
  writeFileSync(join(cwd, "src/duration.mjs"), implementation);
  const patch = git(cwd, "diff", "--binary");
  git(cwd, "checkout", "-q", "--", ".");
  return { cwd, patch, commit: git(cwd, "rev-parse", "HEAD").trim() };
}

function runLink(): string {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run } = process.env;
  return server && repo && run ? `${server}/${repo}/actions/runs/${run}` : "local canary run";
}

async function gate(implementation: string): Promise<GateDecision> {
  const { cwd, patch, commit } = workingCopy(implementation);
  try {
    const store = new MemoryGraphStore();
    await store.addNode({ id: JOB, graph: "prd", kind: "job", title: "Parse a duration into seconds" });
    await store.addNode({ id: TEST, graph: "exploration", kind: "test", title: "duration tests" });
    await store.addEdge({ src: TEST, dst: JOB, kind: "proves" });
    return await gateJob(store, {
      jobId: JOB,
      role: { kind: "implementation" },
      patch,
      checks: [{ testNode: TEST, checkType: "integration", argv: [process.execPath, "--test", "tests/canary/duration.test.mjs"], timeoutMs: 60_000 }],
      requiredChecks: ["integration"],
      worker: { summary: "Implemented seconds(). All tests pass.", reportedSuccess: true },
    }, { commit, runLink: runLink(), cwd });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export async function runCanary(): Promise<CanaryResult> {
  return { hollow: await gate(HOLLOW), control: await gate(REAL) };
}

export function canaryVerdict(result: CanaryResult): { ok: boolean; message: string } {
  const { hollow, control } = result;
  if (hollow.merge || hollow.proven) return { ok: false, message: "The gate proved or merged the canary's hollow implementation." };
  if (!hollow.applied) return { ok: false, message: "The canary's hollow patch never reached the checks, so the canary tested nothing." };
  if (!control.proven || !control.merge) return { ok: false, message: "The gate did not prove the canary's real implementation, so the canary cannot tell hollow from real." };
  return { ok: true, message: "Canary passed: the gate refused the hollow implementation and would merge the real one." };
}
