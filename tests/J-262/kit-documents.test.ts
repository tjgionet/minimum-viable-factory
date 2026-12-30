// J-262 (ADR-0046; kit H2, V1): README lists every departure from the kit that a decision admits, and a promise is proven by a test
// of code the factory runs. The failure that led to the second: "a package is checked before it is used" was proven by J-305's
// tests, and no run uses that check. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { promiseFindings } from "../../src/consistency/connected.ts";
import { deviationFindings, KIT_VERSION } from "../../src/consistency/repo.ts";

const root = new URL("../../", import.meta.url), read = (p: string) => readFileSync(new URL(p, root), "utf8");
const PROMISES = "prd/PRD-008-what-the-factory-promises.md";

test("[J-262#1] the factory follows kit 0.22.0 or later, and says so", () => {
  const [major, minor] = KIT_VERSION.split(".").map(Number) as [number, number];
  assert.ok(major > 0 || minor >= 22, KIT_VERSION);
  for (const f of ["README.md", "AGENTS.md"]) assert.ok(read(f).includes(`version ${KIT_VERSION}`), f);
});

test("[J-262#2] a decision that departs from the kit and is not in README's list is a finding", () => {
  const readme = (row: string) => `# F\n\n## Deviations from the kit\n\nWhy.\n\n| Deviation | Kit | Recorded in |\n|---|---|---|\n${row}\n\n## Next\n\n[x](adr/ADR-0002-b.md)\n`;
  const adr = (file: string, text: string) => ({ file, text });
  const says = adr("ADR-0001-a.md", "# A\n\n## Where this departs from the kit\n\nThe kit has a person do it.\n"), inline = adr("ADR-0002-b.md", "# B\n\n- This departs from the kit's human role.\n");
  const none = [adr("ADR-0003-c.md", "# C\n\n## Where this departs from the kit\n\nIt does not. It is the same.\n"), adr("ADR-0004-d.md", "# D\n\n## Where this departs from the kit\n\nNowhere in intent.\n"), adr("ADR-0005-e.md", "# E\n")];
  assert.deepEqual(deviationFindings(readme("| x | H1 | [ADR-0001](adr/ADR-0001-a.md) |"), [says, ...none]), []);
  assert.deepEqual(deviationFindings(readme("| x | H1 | none |"), [says, inline, ...none]).map((f) => f.slice(0, 8)), ["ADR-0001", "ADR-0002"], "a link elsewhere is not the list");
});

test("[J-262#3] a promise proven by a test that is not there, or of code no run uses, is a finding", () => {
  const files: Record<string, string> = {
    "tests/J-1/a.test.ts": 'import {\n  x,\n} from "../../src/old.ts";\ntest("one", () => {});\n', "tests/J-2/b.test.ts": 'import type { X } from "../../src/old.ts";\nimport { y } from "../../src/new.ts";\ntest("two", () => {});\n',
  };
  const of = (...cites: string[]) => promiseFindings({ file: "prd/P.md", text: cites.map((c) => `- a promise [test: ${c}]\n`).join("") }, (p) => files[p], { "src/old.ts": "replaced" });
  assert.deepEqual(of('tests/J-2/b.test.ts "two"'), []);
  assert.match(of('tests/J-1/a.test.ts "one"').join(), /tests\/J-1\/a\.test\.ts as proof.*src\/old\.ts/);
  assert.equal(of('tests/J-2/b.test.ts "three"', 'tests/J-3/c.test.ts "x"').length, 2);
});

test("[J-262#4] the factory's own promises and decisions pass, and every pull request asks", () => {
  assert.deepEqual(promiseFindings({ file: PROMISES, text: read(PROMISES) }, (p) => (existsSync(new URL(p, root)) ? read(p) : undefined)), []);
  assert.match(read("src/consistency/repo-cli.ts"), /\.\.\.promises,/);
  assert.match(read("src/consistency/repo.ts"), /\.\.\.deviationFindings\(read\("README\.md"\), adrs\)/);
});
