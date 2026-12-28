// J-218 (ADR-0005, ADR-0039): a test file with nothing in it is not taken as a job's tests. The failure that led to it: the
// test writer of Pong's J-11 described twelve tests and handed over an empty file (https://github.com/tjgionet/pong/pull/48).
// It parses, and the check that every criterion is named by a test looked only at files that hold a test.
//   src/build-job/job-patch.ts  checkJobPatch refuses it (no_test_file), in the agent's job and again in the gate
//   src/build-job/build-job.ts  proposeStage sends it back to the test writer, which has its turns left to do better
//   src/gate/early-pass.ts      earlyPassCheck: tests changed since they passed too early, before any code of the job, are
//     judged where they were changed. Without it their job could never merge: the first commit speaks for ever.
// No network: the model is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILD_TURNS, proposeStage } from "../../src/build-job/build-job.ts";
import { earlyPassCheck } from "../../src/gate/early-pass.ts";
import { checkJobPatch } from "../../src/build-job/job-patch.ts";
import { OWN_TEST, scripted, snapshot, stage, TEST_FILES, write } from "../J-113/fixture.ts";

const blank = (content: string) => write({ files: [...TEST_FILES.files, { path: "tests/J-1/more.spec.ts", content }] });
const propose = async (...replies: ReturnType<typeof write>[][]) => {
  const m = scripted(...replies);
  const r = await proposeStage(stage({ stage: "tests", snap: snapshot({}, { ownTests: false }), model: m.fn }));
  return { r, requests: m.requests };
};

test("the gate refuses a tests patch that holds an empty test file, and names it", () => {
  const check = (files: { path: string; content: string }[]) => checkJobPatch({ repository: "acme/game", job: "J-1", stage: "tests", baseSha: "a".repeat(40), title: "J-1: tests", files },
    { factoryRepository: "acme/factory", granted: ["acme/game"], anchors: ["src/"], criteria: ["J-1#1"] });
  const whole = { path: "tests/J-1/a.test.ts", content: "import { test } from 'node:test';\ntest('x [J-1#1]', () => {});\n" };
  assert.deepEqual(check([whole]), { ok: true });
  for (const content of ["", " \n\t\n"]) {
    const r = check([whole, { path: "tests/J-1/win.spec.ts", content }]);
    assert.ok(!r.ok && r.reason === "no_test_file" && r.detail.includes("tests/J-1/win.spec.ts"), JSON.stringify(r));
  }
  assert.deepEqual(check([whole, { path: "tests/J-1/data.txt", content: "" }]), { ok: true }, "a file that is not a test may be empty");
});

test("the test writer is told in the same run, and its next answer is taken", async () => {
  const { r, requests } = await propose([blank("")], [write(TEST_FILES)]);
  assert.ok(r.ok && r.status === "proposed", JSON.stringify(r).slice(0, 300));
  assert.deepEqual(r.patch.files.map((f) => f.path), [OWN_TEST]);
  assert.equal(requests.length, 2);
  const told = requests[1]!.turns!.at(-1)!.results[0]!;
  assert.ok(told.error === true && told.text.includes("tests/J-1/more.spec.ts") && /empty/.test(told.text), told.text);
});

test("one that hands over nothing to the last turn proposes nothing", async () => {
  const { r, requests } = await propose([blank("\n")]);
  assert.ok(!r.ok && r.reason === "no_test_file", JSON.stringify(r).slice(0, 300));
  assert.equal(requests.length, BUILD_TURNS);
});

const [ADDED, REMOVED, REPLACED] = ["a", "b", "c"].map((x) => x.repeat(40)) as [string, string, string];
const FILE = "tests/J-11/win.spec.ts";
type Check = { status: string; conclusion: string | null };
const done = (conclusion: string): Check => ({ status: "completed", conclusion });
/** The commits of the job's tests, oldest first, each with its check, or the status GitHub answers with, and whether its tests are there. */
function judged(commits: { sha: string; check?: Check; answer?: number; none?: boolean }[], report?: string) {
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  const call = async (path: string) => {
    if (path.startsWith("/commits?")) return json([...commits].reverse().map((c) => ({ sha: c.sha })));
    const c = commits.find((x) => path.includes(x.sha))!;
    if (path.startsWith("/git/trees/")) return json({ tree: c.none ? [] : [{ path: FILE, type: "blob" }] });
    if (c.answer !== undefined) return json({}, c.answer);
    const runs = c.check ? [{ name: "test", html_url: `https://github.com/acme/game/actions/runs/1/job/${c.sha[0]}`, ...c.check }] : [];
    return json({ total_count: runs.length, check_runs: runs });
  };
  const spec = (status: string) => JSON.stringify({ config: { rootDir: "/w/tests" }, suites: [{ title: "f", file: "J-11/win.spec.ts", specs: [{ title: "t", file: "J-11/win.spec.ts", tests: [{ projectName: "phone", status }] }], suites: [] }] });
  return earlyPassCheck({ call: call as any, job: "J-11", readReports: async () => ({ ok: true, files: { "unit.txt": "", "playwright.json": spec(report ?? "unexpected") } }) });
}

test("tests that were replaced and then failed count as failing before the code", async () => {
  const empty = { sha: ADDED, check: done("success") }, gone = { sha: REMOVED, check: done("success"), none: true };
  assert.equal((await judged([empty, { sha: REPLACED, check: done("failure") }])).status, "clear", "changed in place");
  assert.equal((await judged([empty, gone, { sha: REPLACED, check: done("failure") }])).status, "clear", "taken away and written again");
});

test("tests that were changed and still pass, or fail only for another job, are still the owner's to decide", async () => {
  const empty = { sha: ADDED, check: done("success") };
  for (const later of [[], [{ sha: REPLACED, check: done("success") }], [{ sha: REMOVED, check: done("success"), none: true }], [{ sha: REPLACED }]]) {
    const r = await judged([empty, ...later]);
    assert.deepEqual([r.status, r.status === "detected" && r.commit], ["detected", ADDED], JSON.stringify(later));
  }
  assert.equal((await judged([empty, { sha: REPLACED, check: done("failure") }], "expected")).status, "detected", "its own tests passed there");
});

test("changed tests that still run, or that GitHub does not answer for, are waited for", async () => {
  const empty = { sha: ADDED, check: done("success") };
  assert.equal((await judged([empty, { sha: REPLACED, check: { status: "in_progress", conclusion: null } }])).status, "pending");
  assert.equal((await judged([empty, { sha: REPLACED, answer: 502 }])).status, "pending");
});
