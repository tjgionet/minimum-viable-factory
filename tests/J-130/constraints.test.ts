// J-130 (ADR-0044; kit SPEC section 2 and E14, QUICK_ASSESSMENT question 11): the product owner and the criteria
// reviewer see the constraints a product must keep.
// Why: a new outcome was checked against earlier asks (locked tests, criteria by subject) but never against the
// enterprise requirements or the ADRs that bind products; tictactoe v7's planning run had none in view (run 51345788564).
//   src/planning/constraints.ts
//     Constraint { id, title, text }
//     adrBindsProducts(text) -> true when the ADR has a line "Binds: products"
//     adrConstraints([{ file, text }]) -> the ADRs that bind products, in ID order: id "ADR-nnnn" from the file name,
//       title from "# ADR-nnnn: <title>", text the decision on its "Fixes:" line
//     requirementConstraints(requirements) -> the in-force enterprise requirements: id, title, statement
//     factoryConstraints(root) -> requirementConstraints(enterprise/) then adrConstraints(adr/), read under root
//     constraintLines(constraints) -> "<id> <title>: <text>", one per constraint
//     constraintsBlock(constraints) -> { label, content }: content is the lines, joined
//   With constraints, proposeJobs and reviewCriteria put the block in their prompt and add their role's rules
//   (PRODUCT_OWNER_CONSTRAINT_RULES, REVIEWER_CONSTRAINT_RULES); without them, the prompt is as before. The
//   propose and review CLIs pass factoryConstraints; src/planning/constraints-cli.ts prints the lines.
//   Every current ADR has a "Fixes:" line.
// No network calls: the model is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  adrBindsProducts, adrConstraints, constraintLines, constraintsBlock, factoryConstraints, requirementConstraints, type Constraint,
} from "../../src/planning/constraints.ts";
import { adrFixes } from "../../src/planning/gaps.ts";
import { PRODUCT_OWNER_CONSTRAINT_RULES, proposeJobs } from "../../src/product-owner/product-owner.ts";
import { REVIEWER_CONSTRAINT_RULES, reviewCriteria } from "../../src/reviewer/reviewer.ts";
import type { RequirementFile } from "../../src/enterprise/requirements.ts";
import type { MeteredCall, ModelRequest } from "../../src/run/run.ts";

const ROOT = new URL("../../", import.meta.url);
const MARKER = "0123456789abcdef0123456789abcdef";

const ADR = (n: string, title: string, extra: string) => ({
  file: `ADR-${n}-x.md`,
  text: `# ADR-${n}: ${title}\n\nStatus: Accepted by the owner, 2026-12-23.\n\n${extra}\n\n## Context\n\nBinds: products is mentioned here only in prose.\n`,
});

test("an ADR binds products only by its own line", () => {
  assert.equal(adrBindsProducts("# ADR\n\nFixes: x\nBinds: products\n"), true);
  assert.equal(adrBindsProducts("# ADR\n\nFixes: x\n"), false);
  assert.equal(adrBindsProducts("# ADR\n\nIt says Binds: products in a sentence.\n"), false);
});

test("the ADRs that bind products are constraints, in ID order, with their decision", () => {
  const cs = adrConstraints([
    ADR("0024", "UIs are tested in a browser", "Fixes: How products with a UI are tested\nBinds: products"),
    ADR("0031", "Builders get a brief", "Fixes: what context builders get"),
    ADR("0022", "Each product has its own repository", "Fixes: where a product lives\nBinds: products"),
  ]);
  assert.deepEqual(cs, [
    { id: "ADR-0022", title: "Each product has its own repository", text: "where a product lives" },
    { id: "ADR-0024", title: "UIs are tested in a browser", text: "how products with a ui are tested" },
  ]);
});

test("only in-force enterprise requirements are constraints", () => {
  const req = (id: string, status: RequirementFile["status"]): RequirementFile => ({ id, title: `T ${id}`, owner: "o", scope: "every-job", status, statement: `S ${id}` });
  assert.deepEqual(requirementConstraints([req("ER-001", "in-force"), req("ER-009", "draft")]), [{ id: "ER-001", title: "T ER-001", text: "S ER-001" }]);
});

test("lines and the block carry each constraint's ID, title and text", () => {
  const cs: Constraint[] = [{ id: "ER-003", title: "Reachable only from the intended source", text: "No ingress is open to the internet." }];
  assert.deepEqual(constraintLines(cs), ["ER-003 Reachable only from the intended source: No ingress is open to the internet."]);
  const b = constraintsBlock(cs);
  assert.equal(b.content, constraintLines(cs).join("\n"));
  assert.ok(b.label.length > 0);
});

test("the factory's constraints: its in-force requirements, then the ADRs that bind products", () => {
  const cs = factoryConstraints(ROOT);
  const ids = cs.map((c) => c.id);
  for (const id of ["ER-001", "ER-002", "ER-003", "ADR-0005", "ADR-0009", "ADR-0022", "ADR-0024", "ADR-0027", "ADR-0041"]) assert.ok(ids.includes(id), id);
  const firstAdr = ids.findIndex((i) => i.startsWith("ADR-"));
  assert.ok(ids.slice(0, firstAdr).every((i) => i.startsWith("ER-")) && ids.slice(firstAdr).every((i) => i.startsWith("ADR-")));
  for (const id of ["ADR-0002", "ADR-0031", "ADR-0034"]) assert.ok(!ids.includes(id), `${id} binds only the factory`);
});

test("every current ADR names the decision it fixes", () => {
  const dir = new URL("adr/", ROOT);
  const files = readdirSync(dir).filter((f) => /^ADR-[0-9]{4}-.*\.md$/.test(f));
  assert.ok(files.length > 30);
  const missing = files.filter((f) => adrFixes(readFileSync(new URL(f, dir), "utf8")) === undefined);
  assert.deepEqual(missing, []);
});

const OUTCOME = "# Add todos\n\nPersonas: Owner\nRepository: owner/todo-cli\n\n## Done when\n- A todo can be added.\n";
const GRAPH = "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n| [PRD-001](prd/PRD-001-list-todos.md) | List todos | outcomes/0001-list.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n| J-1 | Read the todo file | | `src/store.ts` | proven |\n";
const PROPOSAL = JSON.stringify({ repository: "owner/todo-cli", prd: { id: "PRD-002", title: "Add todos" }, jobs: [{ id: "J-2", title: "Add a todo", criteria: ["`todo add x` appends x."], requires: ["J-1"], anchors: ["src/add.ts"] }] });
const CS: Constraint[] = [{ id: "ER-003", title: "Reachable only from the intended source", text: "No ingress is open to the internet." }];

function once(output: string): MeteredCall & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  const f = (async (r: ModelRequest) => { requests.push(r); return { output, tokens: 1, costUsd: 0 }; }) as MeteredCall & { requests: ModelRequest[] };
  f.requests = requests;
  return f;
}

test("with constraints the product owner's prompt has the block and its rules; without, neither", async () => {
  const base = { intentId: "I", outcome: { file: "outcomes/0002-add.md", text: OUTCOME }, factoryRepository: "owner/factory", granted: ["owner/todo-cli"], readGraph: async () => GRAPH, marker: MARKER };
  const c = once(PROPOSAL);
  assert.ok((await proposeJobs({ ...base, call: c, constraints: CS })).ok);
  assert.ok(c.requests[0]!.prompt.includes(constraintLines(CS)[0]!), "the block is in the prompt");
  assert.ok(c.requests[0]!.prompt.includes(PRODUCT_OWNER_CONSTRAINT_RULES.split("\n")[0]!), "the rules are in the instructions");
  const d = once(PROPOSAL);
  assert.ok((await proposeJobs({ ...base, call: d })).ok);
  assert.ok(!d.requests[0]!.prompt.includes(constraintLines(CS)[0]!));
  assert.ok(!d.requests[0]!.prompt.includes(PRODUCT_OWNER_CONSTRAINT_RULES.split("\n")[0]!));
  assert.match(PRODUCT_OWNER_CONSTRAINT_RULES, /constraint/i);
});

test("with constraints the reviewer is told to challenge a criterion that breaks one, naming it", async () => {
  const review = JSON.stringify({ challenges: [{ job: "J-2", missing: "The open port breaks ER-003", why: "ER-003 forbids ingress from anywhere" }] });
  const base = { intentId: "review:x", outcome: { file: "outcomes/0002-add.md", text: OUTCOME }, jobs: [{ id: "J-2", title: "Serve", criteria: ["Port 80 is open to anyone"] }], marker: MARKER };
  const c = once(review);
  const r = await reviewCriteria({ ...base, call: c, constraints: CS });
  assert.ok(r.ok && r.challenges.length === 1, JSON.stringify(r));
  assert.ok(c.requests[0]!.prompt.includes(constraintLines(CS)[0]!));
  assert.ok(c.requests[0]!.prompt.includes(REVIEWER_CONSTRAINT_RULES.split("\n")[0]!));
  assert.match(REVIEWER_CONSTRAINT_RULES, /challenge/i);
  assert.match(REVIEWER_CONSTRAINT_RULES, /ID/);
  const d = once(review);
  await reviewCriteria({ ...base, call: d });
  assert.ok(!d.requests[0]!.prompt.includes(constraintLines(CS)[0]!));
});

for (const cli of ["src/product-owner/propose-cli.ts", "src/reviewer/review-cli.ts"]) {
  test(`${cli} passes the factory's constraints`, () => {
    const text = readFileSync(new URL(cli, ROOT), "utf8");
    assert.match(text, /constraints: factoryConstraints\(/);
  });
}

test("the constraints CLI prints the factory's constraints, one per line", () => {
  const cli = fileURLToPath(new URL("src/planning/constraints-cli.ts", ROOT));
  const out = execFileSync(process.execPath, [cli], { encoding: "utf8" }).trim().split("\n");
  assert.deepEqual(out, constraintLines(factoryConstraints(ROOT)));
});
