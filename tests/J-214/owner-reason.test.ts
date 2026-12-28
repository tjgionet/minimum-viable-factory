// J-214 (ADR-0025, ADR-0050): the owner's reason for sending a job back for more attempts reaches the agent that writes its
// code. The failure that led to it: Pong's J-8 used its six attempts and was sent back with what to do instead, and only
// the reviser was ever given such a reason (found 2026-12-28, before a seventh attempt was paid for).
//   src/store/attempts.ts       attemptsReason(store, job): the reason of the owner's latest send-back that followed a
//     refused attempt at the job, since its last delivery; undefined when there is none
//   src/build-job/build-job.ts  the implementation stage's brief carries it, marked as outside content like the rest
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposeStage } from "../../src/build-job/build-job.ts";
import { CODE_FILES, scripted, snapshot, stage, write } from "../J-113/fixture.ts";

const LABEL = "What the owner said when sending this job back";
const at = (minute: number) => `2026-12-28T10:${String(minute).padStart(2, "0")}:00.000Z`;
const node = (id: string, kind: string, payload: Record<string, unknown>) =>
  JSON.stringify({ op: "node", node: { id, graph: "exploration", kind, status: "open", payload } }) + "\n";
const refused = (minute: number, job = "J-1") => node(`x-${minute}`, "refused-attempt", { jobId: job, reason: "check_failed", detail: "a test failed", at: at(minute) });
const sentBack = (minute: number, reason: string, job = "J-1") => node(`s-${minute}`, "send-back", { jobId: job, by: "owner", reason, at: at(minute) });

async function prompt(...records: string[]): Promise<string> {
  const m = scripted([write(CODE_FILES)]);
  const text = records.join("");
  await proposeStage(stage({ stage: "implementation", snap: { ...snapshot(), records: (f) => (f === "nodes.jsonl" ? text : undefined) }, model: m.fn }));
  return m.requests[0]?.prompt ?? "";
}

test("the owner's reason for more attempts is in the brief of the agent that writes the code, on every one of them", async () => {
  const reason = "Scale each speed in proportion";
  const first = await prompt(refused(1), sentBack(2, reason));
  assert.ok(first.indexOf(LABEL) > 0 && first.indexOf(reason) > first.indexOf(LABEL));
  assert.ok((await prompt(refused(1), sentBack(2, reason), refused(3))).includes(reason), "it holds after a further refusal");
});

test("only the latest reason is given", async () => {
  const p = await prompt(refused(1), sentBack(2, "The old way"), refused(3), sentBack(4, "The new way"));
  assert.ok(p.includes("The new way") && !p.includes("The old way"));
});

test("a reason that was about the job's criteria, or another job's, is not given", async () => {
  assert.ok(!(await prompt(sentBack(1, "Leave that criterion out"))).includes(LABEL), "no attempt came before it: the reviser had it");
  assert.ok(!(await prompt(sentBack(1, "Leave that criterion out"), refused(2))).includes(LABEL));
  assert.ok(!(await prompt(refused(1, "J-2"), sentBack(2, "For the other job", "J-2"))).includes(LABEL));
  assert.ok(!(await prompt()).includes(LABEL));
});

test("the reason is marked as content, so it cannot pass for the factory's own instructions", async () => {
  const p = await prompt(refused(1), sentBack(2, "Scale each speed"));
  const line = p.slice(p.indexOf(LABEL), p.indexOf("Scale each speed"));
  assert.match(line, /\n.*\S.*\n/, "a marker stands between the label and the reason");
});
