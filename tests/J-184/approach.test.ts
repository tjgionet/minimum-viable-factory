// J-184 (ADR-0050 point 2, ADR-0029): each attempt states its approach, and the next chooses another. The failure that
// led to it: tictactoe's J-17 was refused twice for keeping the same rule in its styles (ADR-0035, tictactoe #76, #77).
//   src/build-job/build-job.ts  write_files takes `strategy`; IMPLEMENTER_INSTRUCTIONS say to state it. The patch carries
//     it. One that repeats an approach already tried against the same tests is answered with an error, and on the last
//     turn refused "repeated_strategy". An answer without one is still accepted: the tests stage gives none.
//   src/gate/attempt-fact.ts    a fact holds it (one line, at most 300 characters); factText lists every one tried, first.
// No network: GitHub and the model are faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeJobPatch, encodeJobPatch } from "../../src/build-job/job-patch.ts";
import { BUILD_REFUSALS, BUILD_TURNS, FILES_TOOL, IMPLEMENTER_INSTRUCTIONS, parseFilesOutput, proposeStage, TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";
import { attemptFactFromGitHub, attemptRecords } from "../../src/gate/attempt-records.ts";
import { checkFact, sameStrategy, testsHash } from "../../src/gate/attempt-fact.ts";
import { appOptions, BASE, github, HEAD, J1_PULL, PRODUCT, reader, TEST_CHECK, TYPECHECK_CHECK } from "../J-106/records-fake.ts";
import { CODE_FILES, OWN_TEST, OWN_TEST_TEXT, scripted, snapshot, stage, write } from "../J-113/fixture.ts";

const TRIED = ["Keep the hover rule and raise its specificity", "Remove the hover rule on phones"];
const answer = (strategy?: string) => [write({ ...CODE_FILES, ...(strategy !== undefined ? { strategy } : {}) } as any)];
const HASH = testsHash([{ path: OWN_TEST, content: OWN_TEST_TEXT }]);

/** The records after the gate refused one attempt for each approach, each recorded as the gate records it. */
async function refusedWith(...strategies: string[]) {
  const g = github({ pulls: { "6": { ...J1_PULL(), merged: false, state: "open", merge_commit_sha: null } as any }, checks: { [HEAD]: [TEST_CHECK({ conclusion: "failure" }), TYPECHECK_CHECK()] } });
  for (const strategy of strategies) {
    const patch = decodeJobPatch(encodeJobPatch({ repository: PRODUCT, job: "J-1", stage: "implementation", baseSha: BASE, title: "J-1 code", files: [{ path: "src/main.ts", content: "x\n" }], strategy }));
    const fact = await attemptFactFromGitHub(appOptions(g), { repository: PRODUCT, pr: `https://github.com/${PRODUCT}/pull/6`, patch, readReports: async () => ({ ok: true, files: { "unit.txt": `fail ${OWN_TEST}\n` } }) });
    assert.equal(fact.strategy, strategy);
    assert.ok((await attemptRecords(appOptions(g)).refused({ repository: PRODUCT, job: "J-1", reason: "check_failed", detail: "x", fact: { ...fact, testsSha256: HASH } })).ok);
  }
  return reader(g.recordsFiles());
}
async function propose(records: Awaited<ReturnType<typeof refusedWith>>, ...replies: ReturnType<typeof answer>[]) {
  const m = scripted(...replies);
  const r = await proposeStage(stage({ stage: "implementation", snap: { ...snapshot(), records }, model: m.fn }));
  return { r, requests: m.requests };
}

test("the instructions ask for the approach and a different one each time, and the tool takes it", () => {
  assert.match(IMPLEMENTER_INSTRUCTIONS, /State your approach with your files, as "strategy"/);
  assert.match(IMPLEMENTER_INSTRUCTIONS, /none of them worked: choose a different one/);
  assert.ok(!TEST_WRITER_INSTRUCTIONS.includes("State your approach"));
  assert.equal((FILES_TOOL.schema as any).properties.strategy.type, "string");
});

test("an attempt's approach goes with its patch, and the next attempt is shown every one tried", async () => {
  const { r, requests } = await propose(await refusedWith(...TRIED), answer("Set the colour from the\n  game's state "));
  assert.ok(r.ok && r.status === "proposed", JSON.stringify(r).slice(0, 300));
  assert.equal(r.patch.strategy, "Set the colour from the game's state", "one line");
  const prompt = requests[0]!.prompt;
  const at = TRIED.map((t) => prompt.indexOf(`- ${t}`));
  assert.ok(at[0]! > prompt.indexOf("Your previous attempt at this job was refused") && at[1]! > at[0]!, "oldest first, inside the previous attempt's block");
});

test("an approach that repeats one already tried is sent back, and refused on the last turn", async () => {
  const records = await refusedWith(...TRIED);
  const again = answer("keep the hover rule, and raise its  specificity.");
  const { r, requests } = await propose(records, again, answer("Another way"));
  assert.ok(r.ok && r.status === "proposed" && r.patch.strategy === "Another way");
  assert.match(requests[1]!.turns!.at(-1)!.results[0]!.text, /already tried/);
  const stuck = await propose(records, again);
  assert.equal(!stuck.r.ok && stuck.r.reason, BUILD_REFUSALS.repeatedStrategy);
  assert.equal(stuck.requests.length, BUILD_TURNS);
  assert.ok((await propose(records, answer())).r.ok, "none stated: accepted, as before");
});

test("an approach is one line within its cap, and only its words decide whether two are the same", () => {
  const parsed = parseFilesOutput(JSON.stringify({ ...CODE_FILES, strategy: "x".repeat(900) }));
  assert.ok(parsed.ok && parsed.strategy!.length === 300);
  assert.equal(parseFilesOutput(JSON.stringify({ ...CODE_FILES, strategy: 7 })).ok, false);
  assert.deepEqual(parseFilesOutput(JSON.stringify({ ...CODE_FILES, strategy: " \n" })), { ok: true, ...CODE_FILES });
  assert.ok(sameStrategy("Use a flag.", "use  a FLAG") && !sameStrategy("Use a flag", "Use a timer"));
  const fact = { base: "a", changed: [], diff: "", tests: [], unitFiles: [] };
  assert.equal(checkFact({ ...fact, strategy: "one line" }).strategy, "one line");
  for (const strategy of ["two\nlines", "", "x".repeat(301), 7]) {
    assert.throws(() => checkFact({ ...fact, strategy }), String(strategy).slice(0, 10));
    const patch = { repository: PRODUCT, job: "J-1", stage: "implementation", baseSha: BASE, title: "t", files: CODE_FILES.files, strategy } as any;
    assert.throws(() => decodeJobPatch(encodeJobPatch(patch)), String(strategy).slice(0, 10));
  }
});
