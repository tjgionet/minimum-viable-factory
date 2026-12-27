// J-200 (ADR-0039): the gate finds where a job's tests first ran, when they were added in several commits. Found with Pong's first
// job (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52122390169): the factory commits a job's files one at a time,
// and a product's CI runs only at the last of them, so the oldest commit of a job with two test files has no `test` check, and
// the gate waited for one until it gave up, with every check of the code green.
//   src/gate/early-pass.ts  earlyPassCheck: the oldest commit of the job's tests that has a `test` check
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { earlyPassCheck } from "../../src/gate/early-pass.ts";

const [FIRST, TIP, LATER] = ["a", "b", "c"].map((x) => x.repeat(40)) as [string, string, string];
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
type Check = { status: string; conclusion: string | null };
function github(checks: Record<string, Check>) {
  const call: any = async (path: string) => {
    if (path.startsWith("/commits?")) return json([LATER, TIP, FIRST].map((sha) => ({ sha })));
    const tree = /^\/git\/trees\/([a-c]+)/.exec(path);
    if (tree) return json({ tree: ["tests/J-1/a.spec.ts", ...(tree[1] === FIRST ? [] : ["tests/J-1/b.test.ts"])].map((p) => ({ path: p, type: "blob" })) });
    const at = /^\/commits\/([a-c]+)\/check-runs/.exec(path)![1]!;
    const runs = checks[at] ? [{ name: "test", html_url: `https://github.com/acme/game/actions/runs/1/job/${at[0]}`, ...checks[at] }] : [];
    return json({ total_count: runs.length, check_runs: runs });
  };
  return earlyPassCheck({ call, job: "J-1", readReports: async () => ({ ok: false, detail: "expired" }) });
}
const done = (conclusion: string): Check => ({ status: "completed", conclusion });

test("a job's tests are judged at their oldest commit that CI ran, with every test file there", async () => {
  const passed = await github({ [TIP]: done("success"), [LATER]: done("failure") });
  assert.equal(passed.status, "detected");
  assert.deepEqual(passed.status === "detected" && [passed.commit, passed.files], [TIP, ["tests/J-1/a.spec.ts", "tests/J-1/b.test.ts"]]);
  assert.equal((await github({ [TIP]: done("failure"), [LATER]: done("success") })).status, "clear", "a later run does not speak for the first");
  assert.equal((await github({ [FIRST]: done("failure"), [TIP]: done("success") })).status, "clear");
});

test("a check still running at that commit is waited for, and so is one that is nowhere yet", async () => {
  assert.equal((await github({ [TIP]: { status: "in_progress", conclusion: null }, [LATER]: done("failure") })).status, "pending");
  assert.equal((await github({})).status, "pending");
});
