// J-255 (ADR-0016, ER-001): a secret never reaches a product's repository. Whatever an agent hands over is scanned where the
// gate checks it, before a branch is made. No secret-shaped string is in this file: it is put together here. Locked once merged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkJobPatch, type JobPatch } from "../../src/build-job/job-patch.ts";
import { jobWriter } from "../../src/gate/job-writer.ts";
import { productWriter } from "../../src/gate/product-writer.ts";
import { revisionWriter } from "../../src/gate/revision-writer.ts";
import { holdsSecret, secretsIn } from "../../src/enterprise/secrets.ts";
import { appOptions, github, writes } from "../J-106/records-fake.ts";
import { BASE, product, PRODUCT, TESTS_TEXT } from "../J-219/fake.ts";
import { CHALLENGES, GRAPH, OUTCOME_FILE, PRD, PRD_PATH, RECORDS, PRODUCT as TTT } from "../J-103/tictactoe.ts";
void CHALLENGES;

const KEY = "AKIA" + "IOSFODNN7" + "EXAMPLE";
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const says = (detail: string, file: string, line: number) => {
  assert.match(detail, /ER-001/);
  assert.ok(detail.includes(`${file}, line ${line}`), detail);
  assert.match(detail, /aws-access-key/);
  assert.ok(!detail.includes(KEY) && !detail.includes("IOSFODNN7"), "the secret itself is never shown");
};
const refusal = async (p: Promise<unknown>): Promise<string> => { try { await p; } catch (e) { return (e as Error).message; } return assert.fail("it was not refused"); };

test("[J-255#1] code and tests with a secret are refused before anything is written, and the agent hears why from the same check", async () => {
  const cases: [JobPatch["stage"], string, string, number][] = [
    ["implementation", "src/app.ts", `const a = 1;\nconst k = "${KEY}";\n`, 2],
    ["tests", "tests/J-1/scaffold.test.ts", `${TESTS_TEXT}// ${KEY}\n`, TESTS_TEXT.split("\n").length],
  ];
  for (const [stage, path, content, line] of cases) {
    const g = product();
    const patch: JobPatch = { repository: PRODUCT, job: "J-1", stage, title: "J-1", baseSha: BASE, files: [{ path, content }] };
    const own = checkJobPatch(patch, { factoryRepository: "acme/factory", granted: [PRODUCT], anchors: ["src/app.ts"] });
    assert.ok(!own.ok && own.reason === "adds_secret", JSON.stringify(own));
    says(own.detail, path, line);
    const told = await refusal(jobWriter(g.app).apply(patch));
    says(told, path, line);
    assert.equal(g.refs["main"], BASE);
    assert.deepEqual(Object.keys(g.refs).filter((r) => r !== "main" && r !== "factory-state"), [], "no branch was made");
    const clean = { ...patch, files: [{ path, content: content.replace(KEY, "from the environment") }] };
    assert.deepEqual(checkJobPatch(clean, { factoryRepository: "acme/factory", granted: [PRODUCT], anchors: ["src/app.ts"] }), { ok: true });
  }
});

test("[J-255#2] a plan with a secret is refused before anything is written", async () => {
  const g = github({ main: { "graph.md": GRAPH } });
  const path = "prd/PRD-009-more.md";
  const patch = { repository: TTT, outcome: OUTCOME_FILE, baseGraphSha256: sha256(GRAPH), title: "PRD-009", files: [{ path: "graph.md", content: `${GRAPH}\n` }, { path, content: `# PRD-009\n${KEY}\n` }] };
  says(await refusal(productWriter(appOptions(g)).apply(patch)), path, 2);
  assert.deepEqual(writes(g), []);
});

test("[J-255#3] a revision with a secret is refused before anything is written", async () => {
  const g = github({ main: { "graph.md": GRAPH, [PRD_PATH]: PRD } });
  g.commitRecords(RECORDS, "records");
  const after = "- Empty cells are visually distinct from marked cells\n";
  assert.ok(PRD.includes(after));
  const content = PRD.replace(after, `${after}- The key ${KEY} works\n`);
  const told = await refusal(revisionWriter(appOptions(g)).apply({ repository: TTT, outcome: OUTCOME_FILE, prd: PRD_PATH, basePrdSha256: sha256(PRD), jobs: ["J-2"], content }));
  says(told, "the revised PRD", content.split("\n").findIndex((l) => l.includes(KEY)) + 1);
  assert.deepEqual(writes(g), []);
});

test("[J-255#4] what a refused agent wrote is not kept in its run's trace either", () => {
  const input = { files: [{ path: "src/app.ts", content: `one\n${KEY}\n` }] };
  const call = { offered: [], choice: null, images: [], newTurns: [] };
  const run = (reply: unknown) => ({ runId: "r", intents: [{ intentId: "i", prompt: "p", calls: [{ ...call, reply: JSON.stringify(reply) }] }] });
  assert.equal(holdsSecret(run({ output: "", calls: [{ name: "write_files", input }] })), true, "inside the call");
  assert.equal(holdsSecret(run({ output: JSON.stringify(input), calls: [] })), true, "inside JSON in the answer");
  assert.equal(holdsSecret(run({ output: "one\nAKIA", calls: [] })), false);
  const cli = readFileSync(new URL("../../src/gate/run-record-cli.ts", import.meta.url), "utf8");
  assert.match(cli, /if \(holdsSecret\(c\)\)[^\n]*\n\s*else contents\.set\(/);
});

test("[J-255#5] each file is read on its own, with its own line numbers", () => {
  assert.deepEqual(secretsIn([{ path: "a", content: "x\ny" }, { path: "b", content: `x\n\n${KEY}` }]), [{ file: "b", line: 3, kind: "aws-access-key" }]);
  // A line of a file that looks like a patch's header is still a line of that file.
  assert.deepEqual(secretsIn([{ path: "a", content: `++ b/other\n@@ -1 +90 @@\n${KEY}` }]).map((s) => [s.file, s.line]), [["a", 3]]);
});
