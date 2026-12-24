// J-149 (ADR-0045, ADR-0041): a test named by `it()` is read as one named by `test()`, inside `describe` blocks too, so
// a product whose tests use `describe`/`it` (tictactoe's J-1) can name the criteria they prove.
//   src/planning/locked-tests.ts testNames(source) reads the first argument of each test(...), test.only(...),
//     it(...) and it.only(...) call, in source order; describe(...) names are not tests.
//   criteria.ts testCriteria reads their tags; test-change.ts checkTestChange holds them to the same rules.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { testNames } from "../../src/planning/locked-tests.ts";
import { testCriteria } from "../../src/planning/criteria.ts";
import { checkTestChange, type TestChangeFacts } from "../../src/gate/test-change.ts";

const FILE = (a: string, b: string) => `import { describe, it } from 'node:test';
describe('J-1 – Project scaffold', () => {
  describe('index.html', () => {
    it('${a}', () => {});
    it.only("${b}", () => {});
  });
  test('a plain one', () => {});
});
`;

test("it() names are read in order with test() names, and describe() names are not", () => {
  assert.deepEqual(testNames(FILE("exists at the repo root", "is a non-empty file")), ["exists at the repo root", "is a non-empty file", "a plain one"]);
  assert.deepEqual(testNames("audit(\"x\"); split('y'); submit(`z`);"), []);
});

test("a tag in an it() name links the test to its criterion", () => {
  const t = testCriteria(FILE("exists at the repo root [PRD-001-C2]", "is a non-empty file [PRD-001-C1, PRD-001-C2]"));
  assert.deepEqual(t.map((x) => x.criteria), [["PRD-001-C2"], ["PRD-001-C1", "PRD-001-C2"], []]);
});

const FACTS: TestChangeFacts = { prds: [], proven: new Set(["J-1"]), everPassed: new Set(["J-1"]), typeErrors: new Set(), flaky: new Set() } as unknown as TestChangeFacts;

test("tagging an it() test passes the criterion-tags rule, and dropping one does not", () => {
  const before = FILE("exists at the repo root", "is a non-empty file");
  const tagged = checkTestChange([{ path: "tests/J-1/scaffold.test.ts", status: "modified", before, after: FILE("exists at the repo root [PRD-001-C2]", "is a non-empty file [PRD-001-C2]") }], FACTS);
  assert.equal(tagged.ok, true);
  assert.equal((tagged as { rules: { rule: string }[] }).rules[0]!.rule, "criterion-tags");
  const lost = checkTestChange([{ path: "tests/J-1/scaffold.test.ts", status: "modified", before, after: before.replace("    it('exists at the repo root', () => {});\n", "") }], FACTS);
  assert.equal(lost.ok, false);
  assert.match((lost as { detail: string }).detail, /exists at the repo root/);
});
