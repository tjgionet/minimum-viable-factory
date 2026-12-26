// J-163 (ADR-0045; kit 0.19.0): tictactoe has moved to one test per criterion, so a finding now fails the proof check
// everywhere it is read, instead of being reported beside a green one.
//   src/gate/proof-post.ts proofPasses(verdict, findings?) -> true only when the tree is green and there are no findings.
//   src/gate/proof-post.ts proofCheckRun titles a green tree with findings by their count, and does not call it green.
//   src/proof/check-cli.ts exits, and src/gate/job-apply-cli.ts refuses a job's code (PROOF_RED), by proofPasses.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as post from "../../src/gate/proof-post.ts";

const proofPasses = (post as Record<string, unknown>)["proofPasses"] as (v: { green: boolean; summary: string[] }, findings?: readonly string[]) => boolean;
const FINDING = "PRD-009-C1 has 3 tests";

test("proof passes only on a green tree with no one-test-per-criterion finding", () => {
  assert.equal(proofPasses({ green: true, summary: [] }), true);
  assert.equal(proofPasses({ green: true, summary: [] }, []), true);
  assert.equal(proofPasses({ green: true, summary: [] }, [FINDING]), false);
  assert.equal(proofPasses({ green: false, summary: ["PRD-009#1 is unmet"] }), false);
});

test("a check failed by findings alone says so, and does not say every line is met and stop there", () => {
  const r = post.proofCheckRun({ green: true, summary: [] }, "b".repeat(40), [FINDING]);
  assert.equal(r.conclusion, "failure");
  assert.match(r.output.title, /1 one-test-per-criterion finding/);
  assert.doesNotMatch(r.output.title, /green/);
  assert.match(r.output.summary, /PRD-009-C1 has 3 tests/);
});

test("the command line check and the gate's job writer decide by the same rule", () => {
  for (const p of ["src/proof/check-cli.ts", "src/gate/job-apply-cli.ts"]) {
    const text = readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
    assert.match(text, /proofPasses\(verdict, verdict\.findings\)|proofPasses\(v, v\.findings\)/, p);
  }
});
