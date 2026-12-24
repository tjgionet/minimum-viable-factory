// J-705 fixture: a product repository's state/ directory, written through the factory's own file store, as a state
// branch would hold it. Not a test file itself; the J-705 tests share it.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Jobs, with required check "unit":
//   J-1  proven: its latest unit run passes (an older one failed).
//   J-2  requires J-1, no evidence: on the frontier.
//   J-3  requires J-2: not on the frontier.
//   J-4  its title carries HTML, its status field says "proven" and its worker reported success, but its latest unit
//        run failed, with a run link that is not a GitHub URL: unproven, on the frontier.
//   J-5  passes, but an open challenge: unproven, not on the frontier.
//   J-6  passes one test, but a second test of it fails: unproven, on the frontier. (Changed 2026-12-24 with the
//        owner's yes, ADR-0041: it inherited a requirement, culled in J-162.)
// Escalations: E-1 open, E-2 resolved, E-3 open (newest). Runs: R-1 and R-2.
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileGraphStore } from "../../src/store/file.ts";

export const T0 = new Date("2026-12-18T12:00:00Z");
export const REPO = "acme/widget";
export const REQ = ["unit"] as const;
const H = 3_600_000;
const at = (hoursBefore: number) => new Date(T0.getTime() - hoursBefore * H);

export const HOSTILE_TITLE = `Render <img src=x onerror=alert(1)> & "quotes"`;
export const HOSTILE_SUMMARY = `Three failed attempts on J-4 <script>alert(2)</script>`;
export const BAD_LINK = "javascript:alert(3)";
export const RUN_LINK_1 = "https://github.com/acme/widget/actions/runs/101";

export const ACTIONS_RUNS = [
  { id: 101, name: "CI", status: "completed", conclusion: "success", url: RUN_LINK_1, createdAt: "2026-12-18T10:00:00Z", headSha: "abc1230" },
  { id: 104, name: "CI <b>", status: "in_progress", conclusion: null, url: "https://github.com/acme/widget/actions/runs/104", createdAt: "2026-12-18T11:30:00Z", headSha: "def4560" },
];

/** Writes the fixture state into a new directory and returns it. */
export async function fixtureState(): Promise<string> {
  const dir = join(mkdtempSync(join(tmpdir(), "j705-")), "state");
  const s = await FileGraphStore.open(dir);
  const job = (id: string, title: string) => s.addNode({ id, graph: "prd", kind: "job", title });
  const test = async (id: string, jobId: string) => {
    await s.addNode({ id, graph: "exploration", kind: "test", title: `test of ${jobId}` });
    await s.addEdge({ src: id, dst: jobId, kind: "proves" });
  };

  // Written out of order, so an answer in id order is sorted, not replayed.
  await job("J-6", "Log every call");
  await job("J-3", "Write output");
  await job("J-1", "Parse input");
  await job("J-5", "Explain errors");
  await job("J-2", "Validate input");
  await job("J-4", HOSTILE_TITLE);
  await s.addEdge({ src: "J-2", dst: "J-1", kind: "requires" });
  await s.addEdge({ src: "J-3", dst: "J-2", kind: "requires" });
  for (const n of [1, 2, 3, 4, 5, 6]) await test(`T-${n}`, `J-${n}`);

  await s.recordEvidence({ testNode: "T-1", checkType: "unit", runAt: at(3), passed: false, commit: "0000aaa", runLink: "https://github.com/acme/widget/actions/runs/99" });
  await s.recordEvidence({ testNode: "T-1", checkType: "unit", runAt: at(2), passed: true, commit: "abc1230", runLink: RUN_LINK_1 });

  // J-4: the cached status field and the worker's report both say done; the evidence says otherwise.
  await s.setStatus("J-4", "proven");
  await s.recordEvidence({ testNode: "T-4", checkType: "unit", runAt: at(1), passed: false, commit: "bad0001", runLink: BAD_LINK });
  await s.addNode({ id: "I-4", graph: "exploration", kind: "intent", title: "Build J-4" });
  await s.addEdge({ src: "I-4", dst: "J-4", kind: "spawns" });
  await s.recordClaim({ id: "C-4", intentId: "I-4", workerId: "w1", claimedAt: at(2), leaseUntil: at(1) });
  await s.releaseClaim("C-4", { releasedAt: at(1), reportedSuccess: true });

  await s.recordEvidence({ testNode: "T-5", checkType: "unit", runAt: at(2), passed: true, commit: "abc1230", runLink: RUN_LINK_1 });
  await s.addNode({ id: "F-5", graph: "exploration", kind: "finding", title: "criteria miss a failure path" });
  await s.addEdge({ src: "F-5", dst: "J-5", kind: "challenges" });

  await s.recordEvidence({ testNode: "T-6", checkType: "unit", runAt: at(2), passed: true, commit: "abc1230", runLink: RUN_LINK_1 });
  await test("T-6b", "J-6");
  await s.recordEvidence({ testNode: "T-6b", checkType: "unit", runAt: at(2), passed: false, commit: "abc1230", runLink: RUN_LINK_1 });

  await s.recordEscalation({
    id: "E-1", trigger: "repeated-failure", jobId: "J-4", summary: HOSTILE_SUMMARY,
    evidence: ["https://github.com/acme/widget/actions/runs/104"], decision: "Split J-4 or drop it?", openedAt: at(5),
  });
  await s.recordEscalation({ id: "E-2", trigger: "test-looks-wrong", jobId: "J-2", summary: "resolved one", evidence: ["x"], decision: "y", openedAt: at(4) });
  await s.resolveEscalation("E-2", { resolvedAt: at(3), changedOutcome: false });
  await s.recordEscalation({ id: "E-3", trigger: "open-challenge", jobId: "J-5", summary: "J-5 is challenged", evidence: ["finding F-5"], decision: "Resolve or dismiss F-5", openedAt: at(1) });

  const caps = { calls: 100, tokens: 1e6, costUsd: 10, deadline: T0 };
  await s.recordRun({ runId: "R-1", startedAt: at(6), endedAt: at(5), endedBy: "cap", cap: "calls", usage: { calls: 4, tokens: 1000, costUsd: 0.5 }, caps });
  await s.recordRun({ runId: "R-2", startedAt: at(4), endedAt: at(3), endedBy: "frontier-empty", usage: { calls: 6, tokens: 2500, costUsd: 1.25 }, caps });
  return dir;
}

/** A StatusSource over a state directory: what the records say, and nothing else. Counts its reads. */
export function dirSource(dir: string, actions: unknown[] = ACTIONS_RUNS) {
  const reads: string[] = [];
  return {
    reads,
    source: {
      async stateFile(name: string) {
        reads.push(name);
        const p = join(dir, name);
        return existsSync(p) ? readFileSync(p, "utf8") : undefined;
      },
      async actionsRuns() {
        reads.push("actions");
        return structuredClone(actions) as any[];
      },
    },
  };
}
