// J-172 (ADR-0033 point 3; kit V4): a mutation run shows which of a product's tests are weak. It makes one small wrong
// change to the product's code at a time and runs the product's own tests: a change they do not notice is behaviour no
// test holds. Since J-163 a criterion has one test, so a weak one has no second test behind it. It calls no model.
//   src/measure/mutation.ts
//     mutants(files) -> Mutant[] { path, line, before, after, text }: every single change to a .ts file under src/, in
//       file and line order. before and after are the line, trimmed, at most 200 characters; text is the whole changed
//       file. The changes: === and !==, < and <=, > and >=, && and ||, true and false, and a whole number n to n + 1.
//       Nothing in a comment, a string, a template or a pattern changes, nor a type's < >, nor part of a name or a decimal.
//     sample(mutants, limit): at most limit of them, spread evenly over the whole list, the same ones every time.
//     runMutation({ dir, commit, typecheck?, tests, limit, budgetMs, timeoutMs, shard? }) -> MutationReport
//       { commit, total, tried, noticed, invalid, missed: { path, line, before, after }[] }
//       typecheck is one command and tests is a list of them, each [program, ...arguments], run in a copy of dir, which
//       is never changed. A change the type check refuses is invalid: it says nothing about the tests. A test command
//       that fails, or runs past timeoutMs, notices the change; the commands after it are not run. A command
//       stopped at timeoutMs takes everything it started with it. It throws when the
//       tests do not pass on the unchanged code. No change starts after budgetMs: total and tried show what was left.
//       shard { index, of } tries every of-th change of the sample from index (0 first), so runs share the work.
//     mergeReports(reports): the shards' reports as one; it throws unless all are of one commit and one total.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeReports, mutants, runMutation, sample } from "../../src/measure/mutation.ts";

const COMMIT = "c".repeat(40);
const changes = (code: string) => mutants([{ path: "src/a.ts", text: code }]).map((m) => m.after);

test("each change is one small wrong turn in the code, named by its file and line", () => {
  const cases: [string, string[]][] = [
    ["return a === b;", ["return a !== b;"]], ["return a !== b;", ["return a === b;"]],
    ["return a < b;", ["return a <= b;"]], ["return a <= b;", ["return a < b;"]],
    ["return a > b;", ["return a >= b;"]], ["return a >= b;", ["return a > b;"]],
    ["return a && b || c;", ["return a || b || c;", "return a && b && c;"]],
    ["let on = true, off = false;", ["let on = false, off = false;", "let on = true, off = true;"]],
    ["wait(1000);", ["wait(1001);"]], ["return [0, 9];", ["return [1, 9];", "return [0, 10];"]],
    ["const f = (x) => x;", []], ["const x1 = y2;", []], ["return 0.5;", []], ["const isTrue = trueish;", []],
    ["const m = new Map<string, number>();", []], ["let v: Array<string> = w;", []],
    ["// a === 1", []], ["/* a === 1\n b < 2 */", []],
    ["const s = \"a === 1\";", []], ["const s = 'it\\'s 1 < 2';", []], ["const s = `a === 1`;", []],
    ["if (/^a 1 === 2$/.test(s)) go();", []], ["return a / 2 > b / 4;", ["return a / 3 > b / 4;", "return a / 2 >= b / 4;", "return a / 2 > b / 5;"]],
    ["go(\"1\"); // 2\nreturn 3;", ["return 4;"]],
  ];
  for (const [code, after] of cases) assert.deepEqual(changes(code), after, code);
  const files = [
    { path: "src/b.ts", text: "// one\nexport const b = 1;\n" }, { path: "src/a.ts", text: "export const a = 7;\n" },
    { path: "tests/J-1/a.test.ts", text: "const t = 1;\n" }, { path: "src/style.css", text: "a { top: 1px }\n" }, { path: "playwright.config.ts", text: "const p = 1;\n" },
  ];
  assert.deepEqual(mutants(files), [
    { path: "src/a.ts", line: 1, before: "export const a = 7;", after: "export const a = 8;", text: "export const a = 8;\n" },
    { path: "src/b.ts", line: 2, before: "export const b = 1;", after: "export const b = 2;", text: "// one\nexport const b = 2;\n" },
  ], "only the product's own code under src/");
  assert.ok(mutants([{ path: "src/a.ts", text: `go(${"x, ".repeat(300)}1);` }]).every((m) => m.before.length <= 200 && m.after.length <= 200));
});

test("a sample is spread over the whole list, and is the same every time", () => {
  const all = mutants([{ path: "src/a.ts", text: Array.from({ length: 100 }, (_, i) => `f(${i});`).join("\n") }]);
  assert.equal(all.length, 100);
  const ten = sample(all, 10);
  assert.equal(ten.length, 10);
  assert.deepEqual(sample(all, 10), ten);
  assert.equal(new Set(ten.map((m) => Math.floor((m.line - 1) / 10))).size, 10, "one from each tenth");
  assert.deepEqual(sample(all, 500), all);
});

/** A product with one rule, "18 or over", and the test given. */
function product(testBody: string, code = "export const canVote = (age: number): boolean => age >= 18;\n"): string {
  const dir = mkdtempSync(join(tmpdir(), "j172-"));
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(join(dir, "src/vote.ts"), code);
  writeFileSync(join(dir, "tests/vote.test.ts"), `import assert from "node:assert/strict";\nimport * as code from "../src/vote.ts";\n${testBody}\n`);
  return dir;
}
const STRONG = "assert.equal(code.canVote(18), true);\nassert.equal(code.canVote(17), false);";
const WEAK = "assert.equal(code.canVote(40), true);\nassert.equal(code.canVote(3), false);";
const run = (dir: string, o: Partial<Parameters<typeof runMutation>[0]> = {}) =>
  runMutation({ dir, commit: COMMIT, tests: [[process.execPath, "tests/vote.test.ts"]], limit: 50, budgetMs: 60_000, timeoutMs: 20_000, ...o });

test("a product whose tests notice every change has none missed; a weak test's misses are named by file and line", async () => {
  const strong = product(STRONG);
  assert.deepEqual(await run(strong), { commit: COMMIT, total: 2, tried: 2, noticed: 2, invalid: 0, missed: [] });
  assert.match(readFileSync(join(strong, "src/vote.ts"), "utf8"), /age >= 18/, "the product's own folder is not changed");
  const before = "export const canVote = (age: number): boolean => age >= 18;";
  assert.deepEqual(await run(product(WEAK)), {
    commit: COMMIT, total: 2, tried: 2, noticed: 0, invalid: 0,
    missed: [{ path: "src/vote.ts", line: 1, before, after: before.replace(">=", ">") }, { path: "src/vote.ts", line: 1, before, after: before.replace("18", "19") }],
  });
});

test("a change the type check refuses is not held against the tests, and one that never ends is noticed", async () => {
  const typecheck = [process.execPath, "-e", "process.exit(require('fs').readFileSync('src/vote.ts','utf8').includes('19') ? 1 : 0)"];
  const r = await run(product(WEAK), { typecheck });
  assert.deepEqual([r.tried, r.noticed, r.invalid, r.missed.length], [2, 0, 1, 1]);
  const endless = product("assert.equal(code.last(), 0);", "export function last(): number {\n  let i = 3;\n  while (i !== 0) i -= 3;\n  return i;\n}\n");
  const e = await run(endless, { timeoutMs: 1500 });
  assert.deepEqual([e.total, e.noticed, e.missed], [4, 4, []], "3 to 4 never reaches 0");
});

test("nothing a stopped test started is left running, so the next change is judged on its own", async () => {
  // Playwright starts the product's server in a process group of its own. One left behind held the port, and every later
  // change then failed to start and looked noticed (seen in a trial on tictactoe, 2026-12-26).
  const pids = join(mkdtempSync(join(tmpdir(), "j172-pids-")), "pids");
  const dir = product(`import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
const server = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
appendFileSync(${JSON.stringify(pids)}, server.pid + "\\n");
try { assert.equal(code.last(), 0); } finally { server.kill("SIGKILL"); }`, "export function last(): number {\n  let i = 3;\n  while (i !== 0) i -= 3;\n  return i;\n}\n");
  const r = await run(dir, { timeoutMs: 1500 });
  assert.equal(r.noticed, r.total);
  const started = readFileSync(pids, "utf8").trim().split("\n").map(Number);
  assert.equal(started.length, 1 + r.total);
  const alive = () => started.filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } });
  for (let i = 0; i < 20 && alive().length > 0; i++) await new Promise((done) => setTimeout(done, 100));
  const left = alive();
  for (const pid of left) process.kill(pid, "SIGKILL");
  assert.deepEqual(left, []);
});

test("it does not judge tests that already fail", async () => {
  await assert.rejects(run(product("assert.equal(code.canVote(18), false);")), /unchanged/);
});

test("what the budget, the sample or another shard left out is shown, not hidden", async () => {
  const weak = product(WEAK);
  const none = await run(weak, { budgetMs: 0 });
  assert.deepEqual([none.total, none.tried], [2, 0]);
  const one = await run(weak, { limit: 1 });
  assert.deepEqual([one.total, one.tried], [2, 1]);
  const shards = await Promise.all([0, 1].map((index) => run(weak, { shard: { index, of: 2 } })));
  assert.deepEqual(shards.map((s) => [s.total, s.tried]), [[2, 1], [2, 1]]);
  assert.deepEqual(mergeReports(shards), await run(weak), "the shards together are the whole run");
  assert.throws(() => mergeReports([shards[0]!, { ...shards[1]!, commit: "d".repeat(40) }]), /commit/);
  assert.throws(() => mergeReports([shards[0]!, { ...shards[1]!, total: 9 }]), /total/);
  assert.throws(() => mergeReports([]));
});
