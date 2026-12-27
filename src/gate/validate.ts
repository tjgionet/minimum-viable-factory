// The gate's validators (PRD-002, J-202; ADR-0004, ADR-0005; kit SPEC section 6, V1). The gate runs each required
// check as a process and records what the process did: exit code 0 passes, anything else fails, including a check
// that cannot start, is killed, or runs past its time limit. A worker's report is accepted and never recorded.
// A reviewer's verdict counts only through its structured challenges: each opens a finding against the job, and
// the review passes only when there are none. Only the gate writes evidence.
import { addChallenge } from "../store/challenges.ts";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { CheckType, Evidence, GraphStore } from "../store/graph-store.ts";

export interface RequiredCheck {
  testNode: string;
  checkType: CheckType;
  /** The command, run without a shell. */
  argv: readonly string[];
  timeoutMs?: number;
}

export interface GateContext {
  /** The commit on the job's branch that the checks run on. */
  commit: string;
  /** The CI run doing the validation. */
  runLink: string;
  /** The job's working copy. */
  cwd: string;
  now?: () => Date;
}

/** What a worker says about its patch. The gate accepts it and records none of it as evidence. */
export interface WorkerResult {
  summary: string;
  reportedSuccess: boolean;
}

export interface ReviewInput {
  jobId: string;
  /** The review test node that proves the job. */
  testNode: string;
  /** The reviewer's output, untrusted: read only as { challenges: { title: string; detail?: string }[] }. */
  verdict: unknown;
}

export interface ValidationInput {
  checks?: readonly RequiredCheck[];
  worker?: WorkerResult;
  review?: ReviewInput;
}

const DEFAULT_TIMEOUT_MS = 30 * 60_000;
const OUTPUT_TAIL = 4_000;

/** Runs the checks in order, then records the review. Returns the evidence written, in the order written. */
export async function validate(store: GraphStore, input: ValidationInput, ctx: GateContext): Promise<Evidence[]> {
  const now = ctx.now ?? (() => new Date());
  const written: Evidence[] = [];
  const record = async (ev: Evidence) => {
    await store.recordEvidence(ev);
    written.push(ev);
  };

  for (const check of input.checks ?? []) {
    const result = await runCheck(check, ctx.cwd);
    await record({
      testNode: check.testNode,
      checkType: check.checkType,
      passed: result.passed,
      runAt: now(),
      commit: ctx.commit,
      runLink: ctx.runLink,
      summary: result.summary,
      artifact: result.outputTail,
    });
  }

  if (input.review) {
    const { jobId, testNode, verdict } = input.review;
    const challenges = readChallenges(verdict);
    if (challenges) {
      for (const c of challenges) {
        const id = randomUUID();
        await store.addNode({ id, graph: "exploration", kind: "finding", title: c.title, payload: c.detail === undefined ? {} : { detail: c.detail } });
        await addChallenge(store, id, jobId);
      }
    }
    await record({
      testNode,
      checkType: "review",
      passed: challenges !== undefined && challenges.length === 0,
      runAt: now(),
      commit: ctx.commit,
      runLink: ctx.runLink,
      summary: challenges === undefined ? "review verdict unreadable" : `${challenges.length} challenge(s) raised`,
    });
  }

  return written;
}

function readChallenges(verdict: unknown): { title: string; detail?: string }[] | undefined {
  if (typeof verdict !== "object" || verdict === null) return undefined;
  const list = (verdict as { challenges?: unknown }).challenges;
  if (!Array.isArray(list)) return undefined;
  const out: { title: string; detail?: string }[] = [];
  for (const c of list) {
    if (typeof c !== "object" || c === null) return undefined;
    const { title, detail } = c as { title?: unknown; detail?: unknown };
    if (typeof title !== "string" || title.trim() === "") return undefined;
    if (detail !== undefined && typeof detail !== "string") return undefined;
    out.push(detail === undefined ? { title } : { title, detail });
  }
  return out;
}

interface CheckResult {
  passed: boolean;
  summary: string;
  outputTail: string;
}

// A check runs the worker's code, and the gate holds the token that writes (ADR-0004). A check gets only what a
// process needs to run, never the gate's own environment.
const PASSED_THROUGH = ["PATH", "HOME", "LANG", "TMPDIR", "SYSTEMROOT"] as const;

function checkEnvironment(): Record<string, string> {
  const env: Record<string, string> = { CI: "true" };
  for (const name of PASSED_THROUGH) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

function runCheck(check: RequiredCheck, cwd: string): Promise<CheckResult> {
  const [command, ...args] = check.argv;
  if (command === undefined) return Promise.resolve({ passed: false, summary: "no command", outputTail: "" });
  return new Promise((resolve) => {
    let output = "";
    let settled = false;
    const done = (passed: boolean, summary: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ passed, summary, outputTail: output.slice(-OUTPUT_TAIL) });
    };
    const child = spawn(command, args, { cwd, env: checkEnvironment(), stdio: ["ignore", "pipe", "pipe"], shell: false });
    const keep = (chunk: Buffer) => { output = (output + chunk.toString("utf8")).slice(-OUTPUT_TAIL * 2); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      done(false, `timed out after ${check.timeoutMs ?? DEFAULT_TIMEOUT_MS} ms`);
    }, check.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    child.on("error", (err) => done(false, `could not start: ${err.message}`));
    child.on("close", (code, signal) => {
      if (signal !== null) done(false, `killed by ${signal}`);
      else done(code === 0, `exit code ${code}`);
    });
  });
}
