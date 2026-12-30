// J-125 (ADR-0041): no file under tests/ is removed or renamed, one with no test of its own included: other tests can rest on a
// helper or a data file. Found by breaking the rule on purpose (PRD-008): the first tests saw only files whose tests would be lost.
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTestChange, type TestChangeFacts } from "../../src/gate/test-change.ts";

const facts: TestChangeFacts = { prds: ["- Owner: change locked test tests/J-30/helper.ts"], proven: new Set(), everPassed: new Set(), typeErrors: new Set(), flaky: new Set() };

test("no file under tests/ is removed or renamed, a helper without a test of its own included", () => {
  const helper = "export const deck = 52;\n";
  for (const [status, after] of [["removed", undefined], ["renamed", helper]] as const) {
    const r = checkTestChange([{ path: "tests/J-30/helper.ts", status, before: helper, ...(after === undefined ? {} : { after }) }], facts);
    assert.equal(r.ok, false, status);
    assert.match((r as { detail: string }).detail, /only the owner removes a test/, status);
  }
  assert.equal(checkTestChange([{ path: "tests/J-30/a.test.ts", status: "renamed", before: "test('a', () => {});", after: "test('a', () => {});" }], facts).ok, false, "a file under another name is not the file that was locked");
});
