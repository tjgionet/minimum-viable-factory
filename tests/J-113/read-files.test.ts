// J-113 (ADR-0031 points 4 to 6; ADR-0007; PRD-001 J-113): the builder may read files in scope from the build's
// snapshot, in turns, under the run's caps; a stage that never proposes is refused. Contract, beside brief.test.ts's:
//   src/run/run.ts
//     ToolCall { id, name, input: Record<string, unknown> }
//     ToolTurn { calls: ToolCall[]; results: { id, text, error?: true }[] }: the builder's calls in one turn, and the
//       answer to each, by the call's id, in the same order.
//     ModelRequest gains tools?, choice? ("any", or the name of the one tool the model must call) and turns?.
//     ModelResponse gains calls?: the tool calls of the reply. A reply without calls is read as before: its output is
//       the write_files input (J-106's models).
//   src/build-job/build-job.ts
//     READ_CHARS = 60_000: the most characters of files one turn's reads return.
//     BUILD_REFUSALS.noProposal = "no_proposal"
//     proposeStage: each turn is one metered call. A write_files call ends the stage, as J-106's single call did.
//       Otherwise each read_files call is answered: each file in the scope that the snapshot has, as marked data (its
//       path the first line), until READ_CHARS is reached (the first file of a turn is always returned); any other
//       path is refused by name, and the answer says why ("outside" the scope, "not found", or over READ_CHARS). An
//       answer that returns no file is an error. Any other tool, or input that is not a list of paths, is answered
//       with an error. The next request carries every turn so far. The last of BUILD_TURNS requests forces
//       write_files (choice "write_files"); the others leave the choice to the builder ("any").
//     Every result of a stage that called the model carries reads: the paths returned, once each, in order, and
//       refusedReads: the paths refused, once each, in order.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILD_REFUSALS, BUILD_TURNS, READ_CHARS, proposeStage } from "../../src/build-job/build-job.ts";
import { beginLine } from "../../src/untrusted/marked-data.ts";
import { CI_TEXT, CODE_FILES, MAIN_TEXT, MARKER, call, caps, read, scripted, snapshot, stage, write } from "./fixture.ts";

test("reading a file in scope returns it as marked data, and the files proposed after it end the stage", async () => {
  const r1 = read("src/main.ts", "tests/J-2/t0.spec.ts");
  const m = scripted([r1], [write(CODE_FILES)]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot({ "tests/J-2/t0.spec.ts": "// EARLIER-TEST\n" }), model: m.fn }));
  assert.equal(r.ok && r.status, "proposed", JSON.stringify(r).slice(0, 300));
  assert.deepEqual((r as any).patch.files, CODE_FILES.files);
  assert.deepEqual((r as any).reads, ["src/main.ts", "tests/J-2/t0.spec.ts"]);
  assert.deepEqual((r as any).refusedReads, []);
  assert.deepEqual(r.usage, { calls: 2, tokens: 2000, costUsd: 0.02 });
  assert.equal(m.requests.length, 2);
  const turns = m.requests[1]!.turns!;
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0]!.calls, [r1]);
  assert.equal(turns[0]!.results.length, 1);
  const answer = turns[0]!.results[0]!;
  assert.equal(answer.id, r1.id);
  assert.equal(answer.error, undefined);
  assert.ok(answer.text.includes(beginLine(MARKER)), "files come back as marked data");
  assert.ok(answer.text.includes(MAIN_TEXT));
  assert.ok(answer.text.includes("EARLIER-TEST"));
  assert.equal(m.requests[1]!.prompt, m.requests[0]!.prompt, "the brief is sent again as it was");
});

test("reading .github/ci.yml, or anything else outside the scope, is refused and the refusal shown", async () => {
  const paths = [".github/workflows/ci.yml", "README.md", "../etc/passwd", "tests/J-7/none.spec.ts"];
  const r1 = read(...paths);
  const m = scripted([r1], [write(CODE_FILES)]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot(), model: m.fn }));
  assert.equal(r.ok, true);
  assert.deepEqual((r as any).reads, []);
  assert.deepEqual((r as any).refusedReads, paths);
  const answer = m.requests[1]!.turns![0]!.results[0]!;
  assert.equal(answer.error, true, "an answer with no file is an error");
  assert.ok(!answer.text.includes(CI_TEXT.trim()), "the workflow is never returned");
  assert.ok(!answer.text.includes("README-OUTSIDE-SCOPE"));
  for (const p of paths) assert.ok(answer.text.includes(p), `the refusal names ${p}`);
  assert.match(answer.text, /outside/);
  assert.match(answer.text, /not found/, "a path in scope that the snapshot does not have");
});

test("a turn returns at most READ_CHARS of files; the rest is refused and can be read in the next turn", async () => {
  assert.equal(READ_CHARS, 60_000);
  const a = "// FILE-A\n" + "a".repeat(40_000);
  const b = "// FILE-B\n" + "b".repeat(40_000);
  const huge = "// FILE-HUGE\n" + "h".repeat(90_000);
  const m = scripted([read("src/a.ts", "src/b.ts")], [read("src/b.ts")], [read("src/huge.ts")], [write(CODE_FILES)]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot({ "src/a.ts": a, "src/b.ts": b, "src/huge.ts": huge }), model: m.fn }));
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  const first = m.requests[1]!.turns![0]!.results[0]!;
  assert.ok(first.text.includes("FILE-A"));
  assert.ok(!first.text.includes("FILE-B"));
  assert.ok(first.text.includes("src/b.ts"), "the file left out is named");
  assert.ok(first.text.includes(String(READ_CHARS)), "and why");
  assert.ok(m.requests[2]!.turns![1]!.results[0]!.text.includes("FILE-B"), "it is returned in the next turn");
  assert.ok(m.requests[3]!.turns![2]!.results[0]!.text.includes("FILE-HUGE"), "a turn's first file is always returned");
  assert.deepEqual((r as any).reads, ["src/a.ts", "src/b.ts", "src/huge.ts"]);
  assert.deepEqual((r as any).refusedReads, ["src/b.ts"]);
});

test("a stage that never proposes is refused after six turns; the last turn forces write_files", async () => {
  const m = scripted([read("src/main.ts")]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot(), model: m.fn }));
  assert.equal(!r.ok && r.reason, BUILD_REFUSALS.noProposal, JSON.stringify(r).slice(0, 300));
  assert.equal(BUILD_REFUSALS.noProposal, "no_proposal");
  assert.equal(m.requests.length, BUILD_TURNS);
  assert.deepEqual(m.requests.map((q) => q.choice), ["any", "any", "any", "any", "any", "write_files"]);
  assert.deepEqual(m.requests.map((q) => q.turns!.length), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(r.usage, { calls: 6, tokens: 6000, costUsd: 0.06 });
  assert.deepEqual((r as any).reads, ["src/main.ts"]);
});

test("every turn counts against the run's caps", async () => {
  const m = scripted([read("src/main.ts")]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot(), model: m.fn, caps: caps({ calls: 3 }) }));
  assert.equal(!r.ok && r.reason, BUILD_REFUSALS.capReached);
  assert.equal(m.requests.length, 3);
  assert.deepEqual((r as any).reads, ["src/main.ts"]);
});

test("another tool, or input that is not a list of paths, is answered with an error and the stage goes on", async () => {
  const shell = call("run_shell", { command: "cat .github/workflows/ci.yml" });
  const bad = call("read_files", { paths: "src/main.ts" });
  const m = scripted([shell, bad], [write(CODE_FILES)]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot(), model: m.fn }));
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  const results = m.requests[1]!.turns![0]!.results;
  assert.deepEqual(results.map((x) => x.id), [shell.id, bad.id]);
  assert.deepEqual(results.map((x) => x.error), [true, true]);
  assert.ok(!results.some((x) => x.text.includes(CI_TEXT.trim())));
  assert.deepEqual((r as any).reads, []);
});

test("files proposed in the same turn as a read end the stage without reading", async () => {
  const m = scripted([read("src/main.ts"), write(CODE_FILES)]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot(), model: m.fn }));
  assert.equal(r.ok && r.status, "proposed");
  assert.equal(m.requests.length, 1);
  assert.deepEqual((r as any).reads, []);
});

test("proposed files are checked as before: a path outside the anchors is refused", async () => {
  const m = scripted([read("src/main.ts")], [write({ files: [{ path: ".github/workflows/x.yml", content: "on: push\n" }] })]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot(), model: m.fn }));
  assert.equal(!r.ok && r.reason, BUILD_REFUSALS.pathNotAllowed);
});
