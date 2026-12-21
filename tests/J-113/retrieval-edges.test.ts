// J-113 (ADR-0031 points 2, 4, 5): edges of the read tool and the brief that the first tests left open (mutation
// check of the implementation). Contract, beside read-files.test.ts's:
//   - a read_files call whose paths are not all strings is answered with an error, and nothing is read;
//   - each path not returned has its own part of the answer, naming it with JSON quotes and saying why: "outside" the
//     scope (whether or not the repository has it), "not found" (a path in scope the snapshot does not have), or
//     over READ_CHARS;
//   - refusedReads lists a path once, however often it was refused;
//   - the job's brief, in the first prompt, carries its requires.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposeStage } from "../../src/build-job/build-job.ts";
import { CODE_FILES, call, read, scripted, snapshot, stage, write } from "./fixture.ts";

test("paths that are not all strings are answered with an error, and nothing is read", async () => {
  const bad = call("read_files", { paths: [1, "src/main.ts"] });
  const m = scripted([bad], [write(CODE_FILES)]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot(), model: m.fn }));
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  const answer = m.requests[1]!.turns![0]!.results[0]!;
  assert.equal(answer.error, true);
  assert.ok(!answer.text.includes("MAIN-SOURCE"));
  assert.deepEqual((r as any).reads, []);
});

test("each path not returned is named with its own reason", async () => {
  const m = scripted([read("README.md", ".github/workflows/ci.yml", "docs/missing.md", "tests/J-7/none.spec.ts")], [write(CODE_FILES)]);
  await proposeStage(stage({ stage: "implementation", snap: snapshot(), model: m.fn }));
  const parts = m.requests[1]!.turns![0]!.results[0]!.text.split("\n\n");
  const reason = (p: string) => {
    const part = parts.find((x) => x.includes(JSON.stringify(p)));
    assert.ok(part, `${p} is named`);
    return part!;
  };
  assert.match(reason("README.md"), /outside/);
  assert.match(reason(".github/workflows/ci.yml"), /outside/);
  assert.match(reason("docs/missing.md"), /outside/);
  assert.match(reason("tests/J-7/none.spec.ts"), /not found/);
  assert.doesNotMatch(reason("tests/J-7/none.spec.ts"), /outside/);
});

test("a path refused more than once is listed once", async () => {
  const m = scripted([read("README.md", "README.md")], [read("README.md")], [write(CODE_FILES)]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot(), model: m.fn }));
  assert.deepEqual((r as any).refusedReads, ["README.md"]);
});

test("the job's brief carries its requires", async () => {
  const m = scripted([write(CODE_FILES)]);
  await proposeStage(stage({ stage: "implementation", snap: snapshot(), model: m.fn }));
  assert.match(m.requests[0]!.prompt, /"requires": \[\]/);
});
