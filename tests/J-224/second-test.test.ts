// J-224: nothing is paid for while no code could merge. A new test in Pong gave two criteria a second test; it merged, proof
// turned red for a reason no code can mend, and three good builds were paid for and refused.
//   src/gate/test-change.ts        a test change that gives a criterion a test in a second file is refused
//   src/gate/test-change-facts.ts  criterionTests: each test on main that names a criterion, from the records
//   src/coordinator/next-step.ts   no build while a criterion has two tests: the owner is told which
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProductJobs, PRODUCT_CHECKS, productStore } from "../../src/build-job/product-jobs.ts";
import { nextStep } from "../../src/coordinator/next-step.ts";
import { checkTestChange, type TestChangeFacts } from "../../src/gate/test-change.ts";
import { testChangeFacts } from "../../src/gate/test-change-facts.ts";

const NOW = new Date("2026-12-28T12:00:00Z");
const PRD = "prd/PRD-001-play.md";
const FILES: Record<string, string> = {
  "graph.md": `# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](${PRD}) | Play | outcomes/play.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Bounce | | \`src/\` | open |\n`,
  [PRD]: `# PRD-001: Play\n\n## Done when\n- It plays\n\n## Jobs\n\n### J-1 Bounce\nRequires: none. Anchors: \`src/\`.\n\n- The ball bounces\n- The ball splits\n`,
};
const UNIT = "tests/J-1/unit.test.ts", GAME = "tests/J-1/game.spec.ts";
type Named = Record<string, string[]>;
async function store(files: Named) {
  const s = await productStore(parseProductJobs(FILES["graph.md"]!, (p) => FILES[p]));
  for (const [path, criteria] of Object.entries(files)) {
    await s.addNode({ id: path, graph: "exploration", kind: "test", title: path, payload: { job: "J-1" } });
    await s.addEdge({ src: path, dst: "J-1", kind: "proves" });
    await s.recordEvidence({ testNode: path, checkType: "integration", passed: false, runAt: NOW, commit: "a".repeat(40), runLink: "l", criteria, tests: criteria.map((c) => ({ name: `t [${c}]`, criteria: [c], passed: false })) });
  }
  return s;
}
const text = (...names: string[]) => names.map((n) => `test('${n}', async () => {});\n`).join("");
const facts = async (files: Named): Promise<TestChangeFacts> => testChangeFacts(await store(files), { prds: [], requiredChecks: PRODUCT_CHECKS, now: NOW });
const added = (after: string) => ({ path: GAME, status: "added" as const, after });

test("a new test of a criterion that another file tests is refused, and says where the first one is", async () => {
  const f = await facts({ [UNIT]: ["J-1#1"] });
  const second = checkTestChange([added(text("in the game [J-1#1]"))], f);
  assert.ok(!second.ok && /J-1#1/.test(second.detail) && second.detail.includes(UNIT), JSON.stringify(second));
  assert.ok(checkTestChange([added(text("in the game [J-1#2]"))], f).ok, "a criterion without a test");
  assert.ok(checkTestChange([added(text("in the game"))], f).ok, "a test that names none");
  const both = checkTestChange([added(text("in the game [J-1#2]")), { path: "tests/J-1/more.spec.ts", status: "added", after: text("again [J-1#2]") }], f);
  assert.ok(!both.ok && /J-1#2/.test(both.detail), "two new files of one change");
});

test("a criterion's label may move from one file to another in one change, and a second one may be taken off", async () => {
  const before = text("alone [J-1#1]"), after = text("alone");
  const moved = checkTestChange([{ path: UNIT, status: "modified", before, after }, added(text("in the game [J-1#1]"))], await facts({ [UNIT]: ["J-1#1"] }));
  assert.ok(moved.ok, JSON.stringify(moved));
  const mended = checkTestChange([{ path: UNIT, status: "modified", before, after }], await facts({ [UNIT]: ["J-1#1"], [GAME]: ["J-1#1"] }));
  assert.ok(mended.ok && mended.rules[0]!.rule === "criterion-tags", JSON.stringify(mended));
});

test("no build is started while a criterion has two tests, and the owner is told which", async () => {
  const next = async (files: Named) => nextStep({ product: "acme/game", outcomes: [], graph: FILES["graph.md"], prd: (p) => FILES[p], store: await store(files), tested: async () => true, decided: [], now: NOW });
  assert.deepEqual(await next({ [UNIT]: ["J-1#1"], [GAME]: ["J-1#2"] }), { step: "build" });
  const held = await next({ [UNIT]: ["J-1#1"], [GAME]: ["J-1#1", "J-1#2"] }) as { none: string };
  assert.match(held.none, /waits for the owner.*J-1#1 has 2 tests/);
});
