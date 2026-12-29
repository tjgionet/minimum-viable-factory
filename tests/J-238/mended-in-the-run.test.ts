// J-238 (ADR-0005, ADR-0029): whatever would have the files an agent hands over refused is said to it in the same run, while it
// has turns left to mend it. The failures that led to it, all on Pong v3 on 2026-12-29, each paid for and thrown away: a test for
// three criteria (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52510284939), a file with no path and a file
// given twice (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52528328518).
//   src/build-job/build-job.ts  proposeStage answers a hand-over with checkJobPatch's own reason
// No network: the model is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILD_TURNS, proposeStage } from "../../src/build-job/build-job.ts";
import { OWN_TEST, scripted, snapshot, stage, TEST_FILES, write } from "../J-113/fixture.ts";

type Files = { files: { path: string; content: string }[] };
const CODE: Files = { files: [{ path: "src/game.ts", content: "export const x = 1;\n" }] };
async function propose(of: "tests" | "implementation", ...replies: Files[]) {
  const m = scripted(...replies.map((r) => [write(r)]));
  const r = await proposeStage(stage({ stage: of, snap: snapshot({}, { ownTests: of === "implementation" }), model: m.fn }));
  return { r, requests: m.requests, told: m.requests[1]?.turns?.at(-1)?.results[0] };
}
const more = (path: string, content: string): Files => ({ files: [...TEST_FILES.files, { path, content }] });

const CASES: [string, "tests" | "implementation", Files, RegExp][] = [
  ["a file given twice", "tests", more(OWN_TEST, TEST_FILES.files[0]!.content), /is in the patch twice/],
  ["a test that names no criterion", "tests", more("tests/J-1/more.test.ts", "import { test } from 'node:test';\ntest('more', () => {});\n"), /names no criterion/],
  ["a file that is not valid TypeScript", "tests", more("tests/J-1/helper.ts", "const = ;\n"), /is not valid TypeScript/],
  ["a file with no path", "implementation", { files: [{ path: "", content: "export {};\n" }] }, /may change only .*not ""/],
  ["a file the job may not change", "implementation", { files: [{ path: "prd/PRD-001.md", content: "x\n" }] }, /may change only/],
];

for (const [name, of, bad, why] of CASES) {
  test(`${name} is sent back in the same run with the reason, and the next answer is taken`, async () => {
    const good = of === "tests" ? TEST_FILES : CODE;
    const { r, requests, told } = await propose(of, bad, good);
    assert.ok(r.ok && r.status === "proposed", JSON.stringify(r).slice(0, 300));
    assert.deepEqual(r.patch.files.map((f) => f.path), good.files.map((f) => f.path));
    assert.equal(requests.length, 2);
    assert.ok(told?.error === true && why.test(told.text), told?.text);
  });
}

test("one that is never mended is still refused, with its reason", async () => {
  const { r, requests } = await propose("implementation", { files: [{ path: "", content: "export {};\n" }] });
  assert.ok(!r.ok && r.reason === "path_not_allowed", JSON.stringify(r).slice(0, 300));
  assert.equal(requests.length, BUILD_TURNS);
});
