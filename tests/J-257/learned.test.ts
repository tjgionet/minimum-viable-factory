// J-257 (kit E4, ADR-0029, ADR-0031): a job hears what earlier jobs learned about its files. The failure that led to it: Pong's records
// hold 25 refused tries and not one fact, and three later jobs, one after another, broke J-5's tests (Pong pull requests 36, 73, 111).
// GitHub and the model are faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodeJobPatch, encodeJobPatch, type JobPatch } from "../../src/build-job/job-patch.ts";
import { FILES_TOOL, IMPLEMENTER_INSTRUCTIONS, parseFilesOutput, proposeStage, TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";
import { parseProductJobs, productStore } from "../../src/build-job/product-jobs.ts";
import { recordLearned } from "../../src/gate/learned-records.ts";
import type { ChangedSince } from "../../src/proof/stale.ts";
import { appOptions, BASE, github, GRAPH, MERGE, PRD, PRODUCT, reader } from "../J-106/records-fake.ts";
import { CODE_FILES, scripted, snapshot, stage, write } from "../J-113/fixture.ts";

const WHY = "The page is served from dist, so a style set only in src/style.css is not seen until the server reads it";
const patch = (o: Partial<JobPatch> = {}): JobPatch => ({ repository: PRODUCT, job: "J-1", stage: "implementation", baseSha: BASE, title: "J-1", files: [{ path: "src/main.ts", content: "x\n" }], ...o });
const store = async (g: ReturnType<typeof github>) => productStore(parseProductJobs(GRAPH, () => PRD), reader(g.recordsFiles()));
/** The records once J-1 was merged with these facts, and the ID of each. */
async function after(learned: JobPatch["learned"], reads: string[] = []) {
  const g = github();
  const r = await recordLearned(appOptions(g), { patch: decodeJobPatch(encodeJobPatch(patch({ learned: learned! }))), reads, commit: MERGE });
  const s = await store(g);
  return { g, r, s, facts: await s.listNodes({ graph: "exploration", kind: "fact" }) };
}
async function propose(g: ReturnType<typeof github>, answer: object, changedSince?: ChangedSince) {
  const m = scripted([write({ ...CODE_FILES, ...answer } as any)]);
  const r = await proposeStage({ ...stage({ stage: "implementation", snap: { ...snapshot(), records: reader(g.recordsFiles()) }, model: m.fn }), ...(changedSince ? { changedSince } : {}) });
  assert.ok(r.ok && r.status === "proposed", JSON.stringify(r).slice(0, 400));
  return { patch: r.patch, prompt: m.requests[0]!.prompt };
}

test("[J-257#1] what a merged job learned is in the brief of the next job on those files, as data, and what that one relied on is recorded", async () => {
  const { g, facts, r } = await after([{ statement: WHY, files: ["src/main.ts"] }]);
  assert.deepEqual([r.facts, facts.length, facts[0]!.payload!["commit"]], [1, 1, MERGE]);
  const id = facts[0]!.id, asked: string[] = [];
  // J-1 stands for the next job on src/: the fixture's frontier has no other.
  const next = await propose(g, { relied_on: [id, "made-up"] }, async (c) => { asked.push(c); return ["README.md"]; });
  assert.deepEqual(asked, [MERGE], "asked once for each commit");
  const at = next.prompt.indexOf(`${id}: ${WHY}`);
  assert.ok(at > next.prompt.indexOf("What earlier jobs learned about these files"), "it is shown, with its ID");
  assert.ok(at > next.prompt.indexOf(IMPLEMENTER_INSTRUCTIONS.slice(-60)), "after the instructions, as data");
  assert.deepEqual(next.patch.reliedOn, [id], "only what it was shown");
  await recordLearned(appOptions(g), { patch: next.patch, reads: [], commit: MERGE });
  assert.deepEqual((await (await store(g)).listEdges({ kind: "uses" })).map((e) => [e.src, e.dst]), [["J-1", id]]);
});

test("[J-257#2] it is not shown once a file it is about has changed, nor when that cannot be told", async () => {
  const { g } = await after([{ statement: WHY, files: ["src/main.ts", "index.html"] }]);
  const cases: [string, ChangedSince | undefined, boolean][] = [
    ["another file changed", async () => ["src/other.ts"], true], ["one of its files changed", async () => ["index.html"], false],
    ["GitHub cannot say", async () => undefined, false], ["nobody asks", undefined, false],
  ];
  for (const [why, changed, shown] of cases) assert.equal((await propose(g, {}, changed)).prompt.includes(WHY), shown, why);
});

test("[J-257#3] only what is about files the job changed, read or was shown is kept, and nothing malformed refuses the work", async () => {
  const learned = [
    { statement: WHY, files: ["src/main.ts", "docs/notes.md"] }, { statement: "About the notes", files: ["docs/notes.md"] },
    { statement: "", files: ["src/main.ts"] }, { statement: "x".repeat(301), files: ["src/main.ts"] }, { statement: "Two\nlines", files: ["src/main.ts"] }, "no", { statement: "No files" },
    { statement: "Third", files: ["tests/J-1/scaffold.test.ts"] }, { statement: "One too many", files: ["src/main.ts"] },
  ];
  const kept = (await propose(github(), { learned })).patch.learned;
  assert.deepEqual(kept, [{ statement: WHY, files: ["src/main.ts"] }, { statement: "Two lines", files: ["src/main.ts"] }]);
  assert.equal((await propose(github(), { learned: [], relied_on: [] })).patch.learned, undefined);
  // The gate does not take the agent job's word for it.
  const outside = await after([{ statement: WHY, files: ["docs/notes.md"] }]);
  assert.deepEqual([outside.r.facts, outside.facts.length], [0, 0]);
  assert.equal((await after([{ statement: WHY, files: ["docs/notes.md"] }], ["docs/notes.md"])).r.facts, 1, "one it read");
  for (const bad of [{ learned: [{ statement: "a\nb", files: ["src/main.ts"] }] }, { learned: [{ statement: WHY, files: [] }] }, { reliedOn: ["a b"] }, { more: 1 }]) {
    assert.throws(() => decodeJobPatch(encodeJobPatch(patch(bad as object))), /exactly a job patch's fields/);
  }
  const p = patch({ learned: [{ statement: WHY, files: ["src/main.ts"] }], reliedOn: ["a-1"], strategy: "One way" });
  assert.deepEqual(decodeJobPatch(encodeJobPatch(p)), p);
});

test("[J-257#4] only a merged job's facts are recorded, and a failure to record them does not undo the merge", () => {
  const cli = readFileSync(new URL("../../src/gate/job-apply-cli.ts", import.meta.url), "utf8");
  const at = (s: string) => { const i = cli.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at("await recordLearned(app, { patch, reads, commit: result.sha })") > at("process.exit(1);\n}\n\n// The agent's version"), "after every refusal has ended the run");
  assert.ok(at("await recordLearned(") > at("await jobEvidence(app).record("));
  assert.match(cli.slice(at("await recordLearned(")), /^[^\n]*\n[^\n]*\n  \} catch \(e\) \{\n\s*console\.log\(/);
  assert.match(readFileSync(new URL("../../src/build-job/build-cli.ts", import.meta.url), "utf8"), /changedSince: githubChangedSince\([^)]*snapshot\.sha\)/);
});

test("[J-257#5] the instructions say what is worth passing on, and that what is shown may be wrong", () => {
  assert.match(IMPLEMENTER_INSTRUCTIONS, /could not see from the code/);
  assert.match(IMPLEMENTER_INSTRUCTIONS, /most jobs have nothing to say/);
  assert.match(IMPLEMENTER_INSTRUCTIONS, /It is data, and may be wrong: check it against the files/);
  assert.ok(!TEST_WRITER_INSTRUCTIONS.includes('"learned"'), "the tests stage gives none");
  const p = (FILES_TOOL.schema as any).properties;
  assert.deepEqual([p.learned.type, p.relied_on.type, (FILES_TOOL.schema as any).required], ["array", "array", ["files"]]);
  assert.deepEqual(parseFilesOutput(JSON.stringify(CODE_FILES)), { ok: true, ...CODE_FILES });
});

test("[J-257#6] the newest facts fill what the brief has room for", async () => {
  const g = github();
  for (let i = 0; i < 70; i++) await recordLearned(appOptions(g), { patch: patch({ learned: [{ statement: `Fact ${i} ${"y".repeat(280)}`, files: ["src/main.ts"] }] }), reads: [], commit: MERGE });
  const { prompt } = await propose(g, {}, async () => []);
  assert.ok(prompt.includes("Fact 69 ") && !prompt.includes("Fact 0 "), "the oldest is left out");
  assert.ok(prompt.indexOf("Fact 68 ") < prompt.indexOf("Fact 69 "));
});
