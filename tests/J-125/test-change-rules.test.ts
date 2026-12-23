// J-125 (ADR-0041): a test changes only under a rule the gate checks in code.
//   src/gate/test-change.ts
//     namedTestChanges(prds) -> Map<path, line>: each "Owner: change locked test <path>" line of the owner's PRDs
//     checkTestChange(files, { prds, proven, everPassed, typeErrors, flaky }) -> { ok: true, rules: [{ path, rule,
//       evidence }] } | { ok: false, detail }
//       Only tests/J-n/ files. "added": rule "new-file". "removed" or "renamed": refused (only the owner removes a
//       test). "modified": every test name before is still there after, and no test newly skipped or marked to fail;
//       then the first rule that holds: "named-by-outcome" (a PRD line names the path), "own-unproven" (its job is not
//       proven and has no passing evidence), "broken-typecheck" (a type error in the file itself), "flaky" (a pass and
//       a fail at one commit). None holds: refused, waiting for the owner.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTestChange, namedTestChanges, type TestChangeFacts } from "../../src/gate/test-change.ts";

const SRC = (...names: string[]) => names.map((n) => `test('${n}', async () => {});`).join("\n");
const none: TestChangeFacts = { prds: [], proven: new Set(["J-4", "J-10"]), everPassed: new Set(["J-4", "J-10"]), typeErrors: new Set(), flaky: new Set() };
const mod = (path: string, before: string, after: string) => ({ path, status: "modified" as const, before, after });

test("an approved PRD's 'Owner: change locked test' line allows exactly that file", () => {
  const prd = "### J-28 Delay\n- Owner: change locked test tests/J-4/bot-move.spec.ts \"bot timing\": the turn is now about 1 s\n";
  assert.deepEqual([...namedTestChanges([prd]).keys()], ["tests/J-4/bot-move.spec.ts"]);
  const ok = checkTestChange([mod("tests/J-4/bot-move.spec.ts", SRC("a", "b"), SRC("a", "b") + "// waits longer")], { ...none, prds: [prd] });
  assert.ok(ok.ok);
  assert.equal(ok.ok && ok.rules[0]!.rule, "named-by-outcome");
  const other = checkTestChange([mod("tests/J-10/tappable.spec.ts", SRC("a"), SRC("a") + "//x")], { ...none, prds: [prd] });
  assert.equal(other.ok, false, "a proven job's test the PRD does not name waits for the owner");
});

test("an unproven job's own test, with no passing evidence, may change", () => {
  const r = checkTestChange([mod("tests/J-30/dim.spec.ts", SRC("a", "b"), SRC("a", "b") + "//fixed")], none);
  assert.ok(r.ok);
  assert.equal(r.ok && r.rules[0]!.rule, "own-unproven");
  const passedOnce = checkTestChange([mod("tests/J-30/dim.spec.ts", SRC("a"), SRC("a") + "//x")], { ...none, everPassed: new Set(["J-30"]) });
  assert.equal(passedOnce.ok, false, "once its tests have passed, they prove something and need a rule");
});

test("a test broken by its own type error, or flaky at one commit, may change", () => {
  const p = "tests/J-29/block.spec.ts";
  const broken = checkTestChange([mod(p, SRC("a"), SRC("a") + "//typed")], { ...none, proven: new Set(["J-29"]), everPassed: new Set(["J-29"]), typeErrors: new Set([p]) });
  assert.equal(broken.ok && broken.rules[0]!.rule, "broken-typecheck");
  const flaky = checkTestChange([mod(p, SRC("a"), SRC("a") + "//waits")], { ...none, proven: new Set(["J-29"]), everPassed: new Set(["J-29"]), flaky: new Set([p]) });
  assert.equal(flaky.ok && flaky.rules[0]!.rule, "flaky");
});

test("whatever the rule: only tests, no test lost or skipped, no file removed; a new file needs no rule", () => {
  const facts = { ...none, proven: new Set<string>(), everPassed: new Set<string>() };
  assert.equal(checkTestChange([{ path: "src/main.ts", status: "modified", before: "", after: "x" }], facts).ok, false);
  assert.equal(checkTestChange([mod("tests/J-30/a.spec.ts", SRC("keep", "drop"), SRC("keep"))], facts).ok, false);
  assert.equal(checkTestChange([mod("tests/J-30/a.spec.ts", SRC("a"), SRC("a") + "\ntest.skip('a', () => {});")], facts).ok, false);
  assert.equal(checkTestChange([{ path: "tests/J-30/a.spec.ts", status: "removed", before: SRC("a") }], facts).ok, false);
  const added = checkTestChange([{ path: "tests/J-10/new.spec.ts", status: "added", after: SRC("n") }], none);
  assert.equal(added.ok && added.rules[0]!.rule, "new-file");
  assert.equal(checkTestChange([], facts).ok, false);
});
