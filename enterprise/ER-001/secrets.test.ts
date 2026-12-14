// ER-001 No secrets committed (PRD-006, J-603; ADR-0016). The requirement's own locked tests.
// The scanner reads only the lines a patch adds. A patch that adds a secret is refused by the gate before it is
// applied, and recorded against ER-001 without the secret itself.
// Fixture secrets are assembled at run time, so no secret-shaped string sits in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findSecrets } from "../../src/enterprise/secrets.ts";
import { gateJob } from "../../src/gate/run.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";

const j = (...parts: string[]) => parts.join("");
const FIXTURES: [string, string][] = [
  ["aws-access-key", j("AKIA", "IOSFODNN7", "EXAMPLE")],
  ["github-token", j("gh", "p_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8")],
  ["github-token", j("github", "_pat_", "11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTU")],
  ["anthropic-key", j("sk", "-ant-", "api03-", "a".repeat(80))],
  ["slack-token", j("xo", "xb-", "1234567890-1234567890-abcdefghijklmnopqrstuvwx")],
  ["private-key", j("-----BEGIN ", "RSA PRIVATE", " KEY-----")],
];

function patchAdding(file: string, line: string): string {
  return [
    `diff --git a/${file} b/${file}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${file}`,
    "@@ -0,0 +1,2 @@",
    "+export const name = \"report\";",
    `+${line}`,
    "",
  ].join("\n");
}

test("each kind of secret in an added line is found, with its file and line, and the secret is not repeated", () => {
  for (const [kind, secret] of FIXTURES) {
    const found = findSecrets(patchAdding("src/config.ts", `const token = "${secret}";`));
    assert.equal(found.length, 1, kind);
    assert.equal(found[0]?.kind, kind);
    assert.equal(found[0]?.file, "src/config.ts");
    assert.equal(found[0]?.line, 2);
    assert.ok(!JSON.stringify(found).includes(secret), `${kind}: the finding does not contain the secret`);
  }
});

test("a removed line, a context line, and ordinary code are not findings", () => {
  const secret = FIXTURES[0]![1];
  const removing = [
    "diff --git a/src/config.ts b/src/config.ts",
    "--- a/src/config.ts",
    "+++ b/src/config.ts",
    "@@ -1,2 +1,1 @@",
    ` export const name = "report";`,
    `-const token = "${secret}";`,
    "",
  ].join("\n");
  assert.deepEqual(findSecrets(removing), []);
  assert.deepEqual(findSecrets(patchAdding("src/a.ts", "const tokens = process.env.API_TOKEN; // read at run time")), []);
  assert.deepEqual(findSecrets(patchAdding("src/a.ts", "const id = \"AKIA is a prefix, not a key\";")), []);
});

function repo(): string {
  const cwd = mkdtempSync(join(tmpdir(), "er001-"));
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd });
  git("init", "-q");
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src", "keep.ts"), "export {};\n");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  return cwd;
}

// The PRD-006 test for ER-001.
test("a patch containing a fixture API key is refused by the gate and recorded against ER-001", async () => {
  const cwd = repo();
  const s = new MemoryGraphStore();
  await s.addNode({ id: "J-1", graph: "prd", kind: "job", title: "A job" });
  const secret = FIXTURES[0]![1];
  const decision = await gateJob(s, {
    jobId: "J-1",
    role: { kind: "implementation" },
    patch: patchAdding("src/config.ts", `export const key = "${secret}";`),
    checks: [{ testNode: "J-1", checkType: "integration", argv: [process.execPath, "-e", "0"] }],
    requiredChecks: ["integration"],
  }, { commit: "a".repeat(40), runLink: "local", cwd });
  assert.equal(decision.applied, false);
  assert.equal(decision.merge, false);
  assert.deepEqual(decision.evidence, [], "no check ran on a refused patch");
  assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" }), "", "nothing was written");
  const findings = await s.listNodes({ kind: "finding" });
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.payload?.["requirementId"], "ER-001");
  assert.equal(findings[0]?.payload?.["jobId"], "J-1");
  assert.ok(!JSON.stringify(findings).includes(secret), "the recorded finding does not contain the secret");
});
