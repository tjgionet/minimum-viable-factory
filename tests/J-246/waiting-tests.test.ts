// J-246 (ADR-0054, ADR-0031): a builder reads the waiting tests of its own job, and of no other. The failure that led to it:
// Pong's J-22 (the court fits every screen) was shown the waiting tests of J-23 and J-15, built those jobs' rules too, and
// broke the keys (https://github.com/tjgionet/pong/pull/102, https://github.com/tjgionet/pong/pull/104).
//   src/build-job/git-snapshot.ts  gitSnapshot(...).waiting: the paths that come from accepted tests not on main yet
//   src/build-job/build-job.ts     proposeStage leaves another job's out of the brief, the index and what may be read
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { proposeStage } from "../../src/build-job/build-job.ts";
import { gitSnapshot } from "../../src/build-job/git-snapshot.ts";
import { CODE_FILES, OWN_TEST, read, scripted, snapshot, stage, TEST_FILES, write } from "../J-113/fixture.ts";

const OTHER = "tests/J-9/other.spec.ts", ON_MAIN = "tests/J-8/before.spec.ts";

for (const at of ["implementation", "tests"] as const) {
  test(`${at}: another job's waiting tests are not in the brief and cannot be read; those on main can`, async () => {
    const base = snapshot({ [OTHER]: "// another job's rule\n", [ON_MAIN]: "// a rule that holds\n" }, { ownTests: at === "implementation" });
    const m = scripted([read(OTHER, ON_MAIN)], [write(at === "tests" ? TEST_FILES : CODE_FILES)]);
    const r = await proposeStage(stage({ stage: at, snap: { ...base, waiting: [OTHER, ...(at === "implementation" ? [OWN_TEST] : [])] }, model: m.fn }));
    assert.equal(m.requests[0]!.prompt.includes("J-9"), false);
    assert.ok(m.requests[0]!.prompt.includes(ON_MAIN));
    if (at === "implementation") assert.ok(m.requests[0]!.prompt.includes(OWN_TEST), "its own waiting tests are what it builds to");
    const answer = m.requests[1]!.turns![0]!.results[0]!.text;
    assert.ok(!answer.includes("another job's rule") && answer.includes("a rule that holds"), answer);
    assert.deepEqual("refusedReads" in r ? r.refusedReads : undefined, [OTHER]);
  });
}

test("the snapshot says which paths wait, and leaves out those already on main", () => {
  const dir = mkdtempSync(join(tmpdir(), "waiting-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" }).trim();
  const put = (path: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), "x\n"); };
  try {
    git("init", "--quiet", "--initial-branch", "main");
    put("src/a.ts"); put(ON_MAIN); git("add", "."); git("commit", "--quiet", "-m", "main");
    git("checkout", "--quiet", "-b", "held"); put(OTHER); git("add", "."); git("commit", "--quiet", "-m", "tests");
    const commit = git("rev-parse", "HEAD");
    git("config", "uploadpack.allowAnySHA1InWant", "true"); git("checkout", "--quiet", "main");
    const s = gitSnapshot("acme/game", { url: `file://${dir}`, held: [{ job: "J-9", commit }, { job: "J-8", commit }] });
    try { assert.deepEqual(s.waiting, [OTHER]); } finally { s.dispose(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
