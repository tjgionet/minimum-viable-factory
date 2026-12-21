// J-114 (ADR-0033; kit H2 and SPEC section 12): PRD-001's deferrals are revisited by a check, not by memory. Factory CI
// fails when a deferral was never revisited, or when the count of proven jobs (the factory's own, from graph.md, plus
// each product's, from its records) is ten or more above its count at its last revisit.
//   src/consistency/deferrals.ts
//     REVISIT_EVERY = 10
//     deferralRows(prd) -> [{ deferred, kit, lastRevisited, provenThen? }]: the rows of the table whose header starts
//       "| Deferred | Kit |" and has "Last revisited" and "Proven jobs then" columns. Throws when there is no such table.
//     deferralProblems(prd, provenNow) -> [{ deferral, rule: "never_revisited" | "overdue", message }]
//       never_revisited: the Last revisited cell does not start with a date (YYYY-MM-DD), or Proven jobs then is not a
//       whole number. overdue: provenNow - provenThen >= REVISIT_EVERY.
//     factoryProvenCount(graph) -> the rows of graph.md's Jobs table whose Status starts with "proven".
//     productProvenCount({ fetch, repository, now }) -> the product's proven jobs by the proof query (PRODUCT_CHECKS):
//       graph.md and its PRDs read from https://raw.githubusercontent.com/<repository>/HEAD/, records from the
//       factory-state branch the same way, with plain GETs and no credential. Rejects when graph.md cannot be read.
//   src/consistency/deferrals-cli.ts, `npm run check:deferrals`: exits 1 on any problem.
// No network calls: GitHub is faked. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deferralProblems, deferralRows, factoryProvenCount, productProvenCount, REVISIT_EVERY } from "../../src/consistency/deferrals.ts";

const HEADER = "| Deferred | Kit | Why it can wait | What version 1 does instead | Last revisited | Proven jobs then |\n|---|---|---|---|---|---|\n";
const row = (name: string, revisited: string, then: string) => `| ${name} | E6 | One at a time is fine. | One at a time. | ${revisited} | ${then} |\n`;
const prd = (...rows: string[]) => `# PRD\n\n## Minimum definition\n\n3. Deferred:\n\n${HEADER}${rows.join("")}\nOwner of every deferral: the owner.\n`;

test("a deferral revisited at 30 proven jobs passes at 39 and fails at 40", () => {
  assert.equal(REVISIT_EVERY, 10);
  const text = prd(row("Parallel workers", "2026-12-21, ADR-0033: still deferred", "30"));
  assert.deepEqual(deferralRows(text), [{ deferred: "Parallel workers", kit: "E6", lastRevisited: "2026-12-21, ADR-0033: still deferred", provenThen: 30 }]);
  assert.deepEqual(deferralProblems(text, 30), []);
  assert.deepEqual(deferralProblems(text, 39), []);
  const late = deferralProblems(text, 40);
  assert.deepEqual(late.map((p) => [p.deferral, p.rule]), [["Parallel workers", "overdue"]]);
  assert.match(late[0]!.message, /30/);
  assert.match(late[0]!.message, /40/);
});

test("a row with no revisit fails, and so does one with no date or no count", () => {
  const text = prd(
    row("Never looked at", "", ""),
    row("No date", "ADR-0033: still deferred", "30"),
    row("No count", "2026-12-21, ADR-0033", ""),
    row("Not a count", "2026-12-21, ADR-0033", "about 30"),
    row("Fine", "2026-12-21, ADR-0033", "30"),
  );
  assert.deepEqual(deferralProblems(text, 31).map((p) => [p.deferral, p.rule]), [
    ["Never looked at", "never_revisited"], ["No date", "never_revisited"], ["No count", "never_revisited"], ["Not a count", "never_revisited"],
  ]);
});

test("a PRD with no deferral table, or one without the revisit columns, is refused", () => {
  assert.throws(() => deferralRows("# PRD\n\nNothing deferred.\n"));
  assert.throws(() => deferralRows("| Deferred | Kit | Why it can wait | What version 1 does instead |\n|---|---|---|---|\n| X | E6 | a | b |\n"));
});

test("PRD-001's deferral table is read: every deferral has been revisited", () => {
  const text = readFileSync(new URL("../../prd/PRD-001-outcome-to-proven-software.md", import.meta.url), "utf8");
  const rows = deferralRows(text);
  assert.ok(rows.length >= 10, `${rows.length} rows`);
  for (const r of rows) assert.ok(r.provenThen !== undefined && /^\d{4}-\d{2}-\d{2}/.test(r.lastRevisited), r.deferred);
});

test("the factory's proven jobs are the Jobs rows whose status starts with proven", () => {
  const graph = "# Graph\n\n## Jobs\n\n| Job | Title | Requires | Constrained by | Status |\n|---|---|---|---|---|\n" +
    "| J-1 | a | | ADR-0001 | proven ([CI run](https://github.com/x/y/actions/runs/1)) |\n" +
    "| J-2 | b | J-1 | ADR-0001 | open |\n" +
    "| J-3 | proven in its title | | ADR-0001 | open |\n" +
    "| J-4 | d | | ADR-0001 | proven |\n\n## Decisions\n\n| ID | Decision |\n|---|---|\n| ADR-0001 | proven |\n";
  assert.equal(factoryProvenCount(graph), 2);
});

test("a product's proven jobs are counted by the proof query from its public graph and records", async () => {
  const PRD_PATH = "prd/PRD-001-widget.md";
  const files: Record<string, string> = {
    "HEAD/graph.md": "# Graph\n\n## Outcomes\n\n| ID | Outcome | Factory outcome |\n|---|---|---|\n" +
      `| [PRD-001](${PRD_PATH}) | Widget | outcomes/widget.md |\n\n## Jobs\n\n| Job | Title | Requires | Anchors | Status |\n|---|---|---|---|---|\n` +
      "| J-1 | One | | `src/` | proven |\n| J-2 | Two | J-1 | `src/` | proven |\n",
    [`HEAD/${PRD_PATH}`]: "# PRD-001\n\n## Jobs\n\n### J-1 One\n- It works.\n\n### J-2 Two\n- It also works.\n",
  };
  const ev = (testNode: string, checkType: string, passed: boolean) =>
    JSON.stringify({ op: "evidence", evidence: { testNode, checkType, runAt: "2026-12-21T10:00:00.000Z", passed, commit: "c".repeat(40), runLink: "https://github.com/acme/widget/actions/runs/1" } }) + "\n";
  files["factory-state/state/nodes.jsonl"] = ["tests/J-1/a.test.ts", "tests/J-2/a.test.ts"]
    .map((id) => JSON.stringify({ op: "node", node: { id, graph: "exploration", kind: "test", title: id, status: "open" } }) + "\n").join("");
  files["factory-state/state/edges.jsonl"] = [["tests/J-1/a.test.ts", "J-1"], ["tests/J-2/a.test.ts", "J-2"]]
    .map(([src, dst]) => JSON.stringify({ op: "edge", edge: { src, dst, kind: "proves" } }) + "\n").join("");
  files["factory-state/state/evidence.jsonl"] = ev("tests/J-1/a.test.ts", "integration", true) + ev("tests/J-1/a.test.ts", "type_check", true) +
    ev("tests/J-2/a.test.ts", "integration", false) + ev("tests/J-2/a.test.ts", "type_check", true);

  const urls: string[] = [];
  const fetch = async (url: string, init?: any) => {
    urls.push(url);
    assert.equal(init?.method ?? "GET", "GET");
    assert.equal(init?.headers?.authorization, undefined, "no credential");
    const prefix = "https://raw.githubusercontent.com/acme/widget/";
    const text = url.startsWith(prefix) ? files[url.slice(prefix.length)] : undefined;
    return new Response(text ?? "404: Not Found", { status: text === undefined ? 404 : 200 });
  };
  assert.equal(await productProvenCount({ fetch, repository: "acme/widget", now: new Date("2026-12-21T12:00:00Z") }), 1, "the graph's status column is not read");
  assert.ok(urls.every((u) => u.startsWith("https://raw.githubusercontent.com/acme/widget/")), urls.join("\n"));

  await assert.rejects(productProvenCount({ fetch, repository: "acme/nothing", now: new Date() }));
});
