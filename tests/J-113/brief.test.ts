// J-113 (ADR-0031 points 2, 3 and 5; PRD-001 J-113): the test writer and the implementer get a brief computed by code
// and capped at BRIEF_CHARS, and an index of every other file in scope. Contract:
//   src/build-job/build-job.ts
//     BRIEF_CHARS = 60_000; BUILD_TURNS = 6
//     READ_FILES_TOOL: { name: "read_files", description, strict: true,
//                        schema: { paths: a list of strings, required, no other keys } }
//     readScope(job: ProductJob, jobs: readonly ProductJob[], paths: readonly string[]) -> string[], sorted: the paths
//       under the job's anchors and under the anchors of the jobs it requires, every file under tests/, and
//       package.json and tsconfig.json; never a path with a segment starting ".git" (.github/ included), whatever an
//       anchor says.
//     proposeStage(...): its first request is { intentId, prompt, tools: [FILES_TOOL, READ_FILES_TOOL], choice: "any",
//       turns: [] }. The prompt starts with the role's instructions; then, as marked data, the job's brief, the files
//       of the brief (package.json and tsconfig.json; for the implementer the job's own tests, always, whatever their
//       size; then the files under the job's anchors while the prompt stays within BRIEF_CHARS), and the index.
//       The index has one line for every file in scope that is not in the brief: "<path>\t<characters>\t<job>", where
//       <job> is J-n for a file under tests/J-n/ and "-" for any other file. Nothing outside the scope is named.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BRIEF_CHARS, BUILD_TURNS, FILES_TOOL, IMPLEMENTER_INSTRUCTIONS, READ_FILES_TOOL, TEST_WRITER_INSTRUCTIONS, proposeStage, readScope,
} from "../../src/build-job/build-job.ts";
import type { ProductJob } from "../../src/build-job/product-jobs.ts";
import { beginLine, endLine } from "../../src/untrusted/marked-data.ts";
import {
  CI_TEXT, CODE_FILES, MAIN_TEXT, MARKER, OWN_TEST, OWN_TEST_TEXT, README_TEXT, TEST_FILES, earlierTests, scripted, snapshot, stage, write,
} from "./fixture.ts";

const unmarked = (prompt: string) => {
  const begin = beginLine(MARKER).replace(/[[\]]/g, "\\$&");
  const end = endLine(MARKER).replace(/[[\]]/g, "\\$&");
  return prompt.replace(new RegExp(`${begin}[\\s\\S]*?${end}`, "g"), "");
};

test("the constants and the read tool are ADR-0031's", () => {
  assert.equal(BRIEF_CHARS, 60_000);
  assert.equal(BUILD_TURNS, 6);
  assert.equal(READ_FILES_TOOL.name, "read_files");
  assert.ok(READ_FILES_TOOL.description.length > 0);
  assert.equal(READ_FILES_TOOL.strict, true);
  const s = READ_FILES_TOOL.schema as any;
  assert.equal(s.type, "object");
  assert.deepEqual(s.required, ["paths"]);
  assert.equal(s.additionalProperties, false);
  assert.deepEqual(Object.keys(s.properties), ["paths"]);
  assert.equal(s.properties.paths.type, "array");
  assert.equal(s.properties.paths.items.type, "string");
});

test("with 200,000 characters of earlier tests, the brief stays under its cap and the index lists every test file left out", async () => {
  const earlier = earlierTests(40, 5000);
  assert.equal(Object.values(earlier).reduce((n, t) => n + t.length, 0), 200_000);
  const m = scripted([write(CODE_FILES)]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot(earlier), model: m.fn }));
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  const prompt = m.requests[0]!.prompt;
  assert.ok(prompt.length <= BRIEF_CHARS, `the prompt is ${prompt.length} characters`);
  assert.ok(prompt.startsWith(IMPLEMENTER_INSTRUCTIONS), "the role's instructions come first");
  assert.ok(prompt.includes(OWN_TEST_TEXT), "the job's own tests are pushed");
  assert.ok(prompt.includes(MAIN_TEXT), "the files under the job's anchors are pushed");
  for (const [path, text] of Object.entries(earlier)) {
    const job = /^tests\/(J-[0-9]+)\//.exec(path)![1];
    assert.ok(prompt.includes(`${path}\t${text.length}\t${job}`), `the index lists ${path}`);
    assert.ok(!prompt.includes(text.slice(0, 16)), `${path}'s content is not pushed`);
  }
});

test("nothing outside the scope is named, and everything from the product is marked data", async () => {
  const m = scripted([write(CODE_FILES)]);
  await proposeStage(stage({ stage: "implementation", snap: snapshot(earlierTests(3, 100)), model: m.fn }));
  const prompt = m.requests[0]!.prompt;
  for (const s of [".github/workflows/ci.yml", CI_TEXT.trim(), "README.md", README_TEXT.trim(), "docs/notes.md", "DOCS-OUTSIDE-SCOPE"]) {
    assert.ok(!prompt.includes(s), `${s} is outside the scope`);
  }
  const outside = unmarked(prompt.slice(IMPLEMENTER_INSTRUCTIONS.length));
  for (const s of ["tests/J-2/t0.spec.ts", OWN_TEST, "OWN-TEST", "MAIN-SOURCE", "INDEX-HTML", "Scaffold project structure"]) {
    assert.ok(prompt.includes(s), `the prompt carries ${s}`);
    assert.ok(!outside.includes(s), `${s} is only inside a marked block`);
  }
});

test("files under the anchors that do not fit are left to the index, and smaller ones still fit", async () => {
  const big = "// BIG-SOURCE\n" + "y".repeat(70_000 - 14);
  const m = scripted([write(CODE_FILES)]);
  await proposeStage(stage({ stage: "implementation", snap: snapshot({ "src/big.ts": big, ...earlierTests(10, 1000) }), model: m.fn }));
  const prompt = m.requests[0]!.prompt;
  assert.ok(prompt.length <= BRIEF_CHARS, `the prompt is ${prompt.length} characters`);
  assert.ok(!prompt.includes("BIG-SOURCE"), "the big file is not pushed");
  assert.ok(prompt.includes(`src/big.ts\t70000\t-`), "it is in the index, so nothing is silently missing");
  assert.ok(prompt.includes(MAIN_TEXT), "a file that fits is still pushed");
  assert.ok(!prompt.includes("src/main.ts\t"), "a file in the brief is not also in the index");
});

test("the implementer always gets the job's own tests, whatever their size", async () => {
  const own = "// OWN-BIG\n" + "z".repeat(70_000);
  const m = scripted([write(CODE_FILES)]);
  await proposeStage(stage({ stage: "implementation", snap: snapshot({ [OWN_TEST]: own }), model: m.fn }));
  assert.ok(m.requests[0]!.prompt.includes(own));
});

test("the test writer's brief is capped too, and lists earlier tests in its index", async () => {
  const earlier = earlierTests(40, 5000);
  const m = scripted([write(TEST_FILES)]);
  const r = await proposeStage(stage({ stage: "tests", snap: snapshot(earlier, { ownTests: false }), model: m.fn }));
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  const prompt = m.requests[0]!.prompt;
  assert.ok(prompt.startsWith(TEST_WRITER_INSTRUCTIONS));
  assert.ok(prompt.length <= BRIEF_CHARS, `the prompt is ${prompt.length} characters`);
  assert.ok(prompt.includes(MAIN_TEXT));
  for (const [path, text] of Object.entries(earlier)) assert.ok(prompt.includes(`${path}\t${text.length}\t`), path);
});

test("the first request offers write_files and read_files, lets the builder choose, and has no turns yet", async () => {
  const m = scripted([write(CODE_FILES)]);
  await proposeStage(stage({ stage: "implementation", snap: snapshot(), model: m.fn }));
  const r0 = m.requests[0]!;
  assert.deepEqual(r0.tools, [FILES_TOOL, READ_FILES_TOOL]);
  assert.equal(r0.choice, "any");
  assert.deepEqual(r0.turns, []);
});

test("the scope is the job's anchors, the anchors of the jobs it requires, every test, and the package files", () => {
  const job = (id: string, anchors: string[], requires: string[] = []): ProductJob => ({ id, title: id, requires, anchors, criteria: ["c"] });
  const jobs = [job("J-1", ["index.html", "src/"]), job("J-2", ["assets/"]), job("J-3", ["lib/"]), job("J-4", ["src/ui/", ".github/"], ["J-2"])];
  const paths = [
    ".github/workflows/ci.yml", "README.md", "assets/x.svg", "docs/n.md", "graph.md", "index.html", "lib/other.ts", "package.json",
    "prd/PRD-001.md", "src/.gitignore", "src/main.ts", "src/ui/board.ts", "tests/J-1/a.test.ts", "tests/J-9/b.spec.ts", "tsconfig.json",
  ];
  assert.deepEqual(readScope(jobs[3]!, jobs, paths), [
    "assets/x.svg", "package.json", "src/ui/board.ts", "tests/J-1/a.test.ts", "tests/J-9/b.spec.ts", "tsconfig.json",
  ]);
  assert.deepEqual(readScope(jobs[0]!, jobs, paths), [
    "index.html", "package.json", "src/main.ts", "src/ui/board.ts", "tests/J-1/a.test.ts", "tests/J-9/b.spec.ts", "tsconfig.json",
  ]);
});

test("the builders' instructions describe the read tool exactly, so a change to it is a new agent version (ADR-0029)", () => {
  for (const instructions of [TEST_WRITER_INSTRUCTIONS, IMPLEMENTER_INSTRUCTIONS]) {
    assert.ok(instructions.includes(READ_FILES_TOOL.description));
    assert.ok(instructions.includes(JSON.stringify(READ_FILES_TOOL.schema)));
    assert.ok(instructions.includes("read_files"));
    assert.ok(instructions.includes(String(BUILD_TURNS)), "the builder knows how many turns it has");
  }
});
