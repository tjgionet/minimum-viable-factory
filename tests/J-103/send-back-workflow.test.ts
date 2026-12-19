// ADR-0025 (PRD-001 J-103): the owner sends a job waiting for the owner back for one more review round through the
// Product records workflow, the same owner-only gate job that records evidence and dismissals. The action is
// send-back; its job and reason reach the script only through env (JOB, REASON), and the gate checks again that the
// one sending it back is the owner. Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// The implementation is .github/workflows/product-records.yml, run as:
//   node src/gate/records-cli.ts "$ACTION"   (send-back: PRODUCT, JOB, REASON; the one sending it back is GITHUB_ACTOR)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkWorkflowText } from "../../src/consistency/workflows.ts";

const NAME = "product-records.yml";
const TEXT = readFileSync(new URL(`../../.github/workflows/${NAME}`, import.meta.url), "utf8");

test("the Product records workflow offers send-back, with the job and the reason, through env only", () => {
  assert.deepEqual(checkWorkflowText(NAME, TEXT), []);
  const on = TEXT.slice(TEXT.indexOf("\non:"), TEXT.indexOf("\npermissions:"));
  const options = /type: choice\n\s+options:\n((?:\s+- [a-z-]+\n)+)/.exec(on);
  assert.ok(options, "the action is a choice");
  assert.deepEqual(options[1]!.trim().split("\n").map((l) => l.trim().replace(/^- /, "")), ["evidence", "dismiss", "send-back"]);
  assert.match(on, /\n {6}job:\n {8}description: "[^"]*send-back[^"]*"\n/, "the job input says it is for send-back");
  assert.match(on, /\n {6}reason:\n {8}description: "[^"]*send-back[^"]*"\n/, "the reason input says it is for send-back");
  assert.match(TEXT, /\n {6}JOB: \$\{\{ inputs\.job \}\}\n/);
  assert.match(TEXT, /\n {6}REASON: \$\{\{ inputs\.reason \}\}\n/);
  assert.match(TEXT, /\n {8}run: node src\/gate\/records-cli\.ts "\$ACTION"\n/);
  assert.match(TEXT, /if: github\.repository == 'tjgionet\/minimum-viable-factory' && github\.actor == github\.repository_owner/);
});

test("the gate's records script accepts send-back, and reads the job and the reason from env", () => {
  const cli = readFileSync(new URL("../../src/gate/records-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /action !== "send-back"/);
  assert.match(cli, /sendBack\(\{ repository: product, job, by: need\("GITHUB_ACTOR"\), reason: need\("REASON"\) \}\)/);
  assert.match(cli, /const job = need\("JOB"\)/);
});
