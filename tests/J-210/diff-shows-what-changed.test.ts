// J-210 (ADR-0035): the next attempt at a job is shown what the last one changed, not everything between its first and last change.
// The failure that led to it: Pong's J-8 changed a large file near its start and its end; the fact held 234 removed lines, was cut
// at its cap before the first added line, and the next attempts made the same mistake
// (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52216175321).
// Contract: attemptFact's diff holds, for each changed file, its "--- <path>" line and then each run of changed lines: "-<line>" for
// each removed one, then "+<line>" for each added one. A run after a file's first starts with "@@ line <n>", its first line's number
// in the file before the change. Lines that did not change are not in it. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { attemptFact, FACT_CAPS } from "../../src/gate/attempt-fact.ts";

const base = "b".repeat(40);
const diffOf = (before: string[], after: string[]) =>
  attemptFact({ base, files: [{ path: "src/a.ts", before: before.join("\n") + "\n", after: after.join("\n") + "\n" }] }).diff;

test("only the lines that changed are in the diff, however far apart the changes are", () => {
  const before = Array.from({ length: 700 }, (_, i) => `const unchanged${i} = "a line that stays as it was";`);
  const after = [...before];
  after.splice(690, 1, "const last = 2;");
  after.splice(300, 0, "const middle = 1;");
  after.splice(5, 2, "const first = 0;");
  const cases: [string, string[], string[], string[]][] = [
    ["three changes across a large file", before, after,
      ["--- src/a.ts", `-${before[5]}`, `-${before[6]}`, "+const first = 0;", "@@ line 301", "+const middle = 1;", "@@ line 691", `-${before[690]}`, "+const last = 2;"]],
    ["changes at both ends", ["a", "b", "c"], ["A", "b", "C"], ["--- src/a.ts", "-a", "+A", "@@ line 3", "-c", "+C"]],
    ["lines removed only", ["a", "b", "c", "d"], ["b", "d"], ["--- src/a.ts", "-a", "@@ line 3", "-c"]],
    ["repeated lines", ["}", "x", "}", "y", "}"], ["}", "x", "n", "}", "y", "}"], ["--- src/a.ts", "+n"]],
  ];
  for (const [name, b, a, expected] of cases) {
    const diff = diffOf(b, a);
    assert.deepEqual(diff.split("\n"), expected, name);
    assert.ok(diff.length <= FACT_CAPS.diffChars, name);
  }
});
