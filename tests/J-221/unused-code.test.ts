// J-221: code that nothing but tests loads is given back to the agent that wrote it. Pong's J-13 was such code: its unit
// tests passed, and in the game the ball went straight through the obstacles.
//   src/build-job/unused.ts     unusedFiles(before, files): the new source files that no code of the product reaches
//   src/build-job/build-job.ts  the implementer is told, with its turns left to do better; then refused, "not_used"
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposeStage } from "../../src/build-job/build-job.ts";
import { unusedFiles } from "../../src/build-job/unused.ts";
import { read, scripted, snapshot, stage, write } from "../J-113/fixture.ts";

const APP: Record<string, string> = {
  "package.json": '{ "scripts": { "start": "node src/serve.ts" } }\n',
  "src/serve.ts": "const page = '<script type=\"module\" src=\"/src/main.js\"></script>';\n",
  "src/main.ts": "import { draw } from './draw.ts';\ndraw();\n",
  "src/draw.ts": "export const draw = () => {};\n",
};
const unused = (files: Record<string, string>, before = APP) =>
  unusedFiles({ paths: Object.keys(before), read: (p) => before[p] }, Object.entries(files).map(([path, content]) => ({ path, content })));
const HIT = { "src/hit.ts": "export const hit = () => 1;\n" };

test("a new source file is unused unless the product's own code reaches it", () => {
  assert.deepEqual(unused(HIT), ["src/hit.ts"]);
  assert.deepEqual(unused({ ...HIT, "tests/J-1/hit.test.ts": "import { hit } from '../../src/hit.ts';\n" }), ["src/hit.ts"], "a test is not the product");
  assert.deepEqual(unused(HIT, { ...APP, "tests/J-1/hit.test.ts": "import { hit } from '../../src/hit.ts';\n" }), ["src/hit.ts"]);
  assert.deepEqual(unused({ ...HIT, "src/main.ts": "// TODO: './hit.ts'\n" }), ["src/hit.ts"], "a comment loads nothing");
  assert.deepEqual(unused({ ...HIT, "src/more.ts": "import { hit } from './hit.ts';\n" }), ["src/hit.ts", "src/more.ts"], "two that only load each other");
  assert.deepEqual(unused({ ...HIT, "src/main.ts": "import { bighit } from './bighit.ts';\n" }), ["src/hit.ts"], "another file's name");
});

test("a new source file that is reached in any of these ways is used", () => {
  const used: [string, Record<string, string>][] = [
    ["an import", { ...HIT, "src/main.ts": "import { hit } from './hit.ts';\n" }],
    ["an import without its ending", { ...HIT, "src/main.ts": "import { hit } from './hit';\n" }],
    ["through another new file", { ...HIT, "src/more.ts": "import { hit } from './hit.ts';\n", "src/draw.ts": "import './more.ts';\n" }],
    ["a script the page loads", { ...HIT, "src/serve.ts": "const page = '<script src=\"/src/hit.js\"></script>';\n" }],
    ["a changed file, not a new one", { "src/draw.ts": "export const draw = () => 2;\n" }],
    ["a folder's index", { "src/hit/index.ts": "export const hit = 1;\n" }],
    ["not source", { "src/style.css": "a {}\n" }],
  ];
  for (const [how, files] of used) assert.deepEqual(unused(files), [], how);
  assert.deepEqual(unused({ "src/other.ts": "export {};\n" }, { "package.json": APP["package.json"]!, "src/main.ts": "export {};\n" }), [], "a product whose files do not load each other yet is not judged");
});

const LINKED = { "src/main.ts": "import { draw } from './draw.ts';\nexport const ready = true;\n", "src/draw.ts": APP["src/draw.ts"]! };
const files = (o: Record<string, string>) => ({ files: Object.entries(o).map(([path, content]) => ({ path, content })) });
const ALONE = files(HIT);
const JOINED = files({ ...HIT, "src/main.ts": "import { hit } from './hit.ts';\nimport { draw } from './draw.ts';\nexport const ready = true;\n" });

test("the implementer is told which file nothing loads, and may hand over a change that uses it", async () => {
  const m = scripted([write(ALONE)], [write(JOINED)]);
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot(LINKED), model: m.fn }));
  assert.ok(r.ok && r.status === "proposed", JSON.stringify(r).slice(0, 300));
  assert.deepEqual(r.patch.files.map((f) => f.path).sort(), ["src/hit.ts", "src/main.ts"]);
  const told = m.requests[1]!.turns!.at(-1)!.results[0]!;
  assert.match(told.text, /src\/hit\.ts/);
  assert.match(told.text, /where the product runs/);
});

test("an implementer that never uses it is refused, and nothing is proposed", async () => {
  const r = await proposeStage(stage({ stage: "implementation", snap: snapshot(LINKED), model: scripted([read("src/main.ts")], [write(ALONE)]).fn }));
  assert.ok(!r.ok && r.reason === "not_used" && /src\/hit\.ts/.test(r.detail), JSON.stringify(r).slice(0, 300));
});
