// J-197 (ADR-0005, ADR-0041): a job's file that is not valid TypeScript is refused before it merges. Tests merge before their
// code and are then locked, while the product's checks are red anyway, so nothing else notices. The failure that led to it:
// tests/J-1/scaffold.test.ts of Pong awaited in a function that is not async (https://github.com/tjgionet/pong/pull/3), so no code
// could make it pass.
//   src/build-job/job-patch.ts  checkJobPatch refuses it (does_not_parse), in the agent's job and again in the gate
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkJobPatch } from "../../src/build-job/job-patch.ts";

const check = (stage: "tests" | "implementation", path: string, content: string) =>
  checkJobPatch({ repository: "acme/game", job: "J-1", stage, baseSha: "a".repeat(40), files: [{ path, content }] } as any, { factoryRepository: "acme/factory", granted: ["acme/game"], anchors: ["src/"] });
const BROKEN = "import { test } from 'node:test';\ntest('x [J-1#1]', () => {\n  const a = await import('node:fs');\n});\n";
const WHOLE = "import { test } from 'node:test';\nimport type { A } from '../../src/not-there-yet.ts';\ntest('x [J-1#1]', async () => {\n  const a: number = (await import('../../src/not-there-yet.ts')).a;\n});\n";

test("a test or source file that does not parse is refused, with its path and what is wrong", () => {
  for (const [stage, path] of [["tests", "tests/J-1/a.test.ts"], ["tests", "tests/J-1/a.spec.ts"], ["implementation", "src/a.ts"]] as const) {
    const r = check(stage, path, BROKEN) as any;
    assert.deepEqual([r.ok, r.reason], [false, "does_not_parse"], path);
    assert.ok(r.detail.includes(path) && /await/.test(r.detail), r.detail);
  }
});

test("a file that parses is not refused for code that does not exist yet, and other kinds of file are not parsed", () => {
  assert.deepEqual(check("tests", "tests/J-1/a.test.ts", WHOLE), { ok: true });
  assert.deepEqual(check("implementation", "src/index.html", "<p>not {TypeScript"), { ok: true });
});
