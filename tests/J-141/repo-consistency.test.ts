// J-141 (ADR-0045, ADR-0046 point 1, ADR-0033): the factory's documents agree with themselves and with the kit.
// Why: the audits of 2026-12-24 found graph.md's Decisions table listing a deleted ADR and missing thirteen, J-106's
// `requires` reading "every other job" (a loop with the jobs that require it), and AGENTS.md and README.md citing kit
// 0.10.2 after newer versions were out.
//   src/consistency/repo.ts
//     KIT_VERSION: the kit version the factory follows.
//     decisionsFindings(graph, adrs: { file, text }[]) -> string[]: an ADR file with no row, a row with no file, a row
//       whose link, title or status differs from the file (status: the Status line's first word).
//     requiresFindings(graph) -> string[]: a Jobs row whose Requires cell is not a list of job IDs in the table, and
//       any cycle of `requires`.
//     kitVersionFindings(texts: { file, text }[]) -> string[]: each "kit … version X" or "kit (version X)" that is not
//       KIT_VERSION.
// The last test reads the factory's own files, so the suite fails when they drift. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { decisionsFindings, KIT_VERSION, kitVersionFindings, requiresFindings } from "../../src/consistency/repo.ts";

const ADR = (n: string, title: string, status = "Accepted by the owner, 2026-12-24.") => ({ file: `ADR-${n}-x.md`, text: `# ADR-${n}: ${title}\n\nStatus: ${status}\n` });
const graph = (rows: string, jobs = "| J-1 | One |  | ADR-0001 | open |\n| J-2 | Two | J-1 | ADR-0001 | open |") => `# Graph

## Jobs

| Job | Title | Requires | Constrained by | Status |
|---|---|---|---|---|
${jobs}

## Decisions

| ADR | Decision | Status |
|---|---|---|
${rows}
`;
const row = (n: string, title: string, status = "Accepted") => `| [ADR-${n}](adr/ADR-${n}-x.md) | ${title} | ${status} |`;

test("the Decisions table lists exactly the ADRs that exist, with their titles and statuses", () => {
  const adrs = [ADR("0001", "One"), ADR("0002", "Two", "Proposed, 2026-12-24.")];
  assert.deepEqual(decisionsFindings(graph([row("0001", "One"), row("0002", "Two", "Proposed")].join("\n")), adrs), []);
  const f = decisionsFindings(graph([row("0001", "One, renamed"), row("0003", "Gone")].join("\n")), adrs);
  assert.ok(f.some((x) => /ADR-0002/.test(x) && /no row/.test(x)), f.join("\n"));
  assert.ok(f.some((x) => /ADR-0003/.test(x) && /no file/.test(x)), f.join("\n"));
  assert.ok(f.some((x) => /ADR-0001/.test(x) && /title/.test(x)), f.join("\n"));
});

test("requires is a list of job IDs in the table, with no cycle", () => {
  assert.deepEqual(requiresFindings(graph(row("0001", "One"))), []);
  assert.ok(requiresFindings(graph(row("0001", "One"), "| J-1 | One | every other job | all | open |")).some((x) => /J-1/.test(x) && /not a list of job IDs/.test(x)));
  assert.ok(requiresFindings(graph(row("0001", "One"), "| J-1 | One | J-2 | x | open |\n| J-2 | Two | J-1 | x | open |")).some((x) => /cycle/.test(x)));
  assert.ok(requiresFindings(graph(row("0001", "One"), "| J-1 | One | J-9 | x | open |")).some((x) => /J-9/.test(x)));
});

test("every kit version cited is the one the factory follows", () => {
  assert.match(KIT_VERSION, /^[0-9]+\.[0-9]+\.[0-9]+$/);
  assert.deepEqual(kitVersionFindings([{ file: "A.md", text: `refer to the machines-that-learn kit (version ${KIT_VERSION}).` }]), []);
  const f = kitVersionFindings([{ file: "R.md", text: "machines-that-learn kit, version 0.10.2 (commit `c7322f5`)." }]);
  assert.equal(f.length, 1);
  assert.match(f[0]!, /R\.md/);
});

test("the factory's own documents are consistent", () => {
  const root = new URL("../../", import.meta.url);
  const read = (p: string) => readFileSync(new URL(p, root), "utf8");
  const adrs = readdirSync(new URL("adr/", root)).filter((f) => /^ADR-[0-9]{4}-.*\.md$/.test(f)).map((file) => ({ file, text: read(`adr/${file}`) }));
  const g = read("graph.md");
  assert.deepEqual(decisionsFindings(g, adrs), []);
  assert.deepEqual(requiresFindings(g), []);
  assert.deepEqual(kitVersionFindings([{ file: "AGENTS.md", text: read("AGENTS.md") }, { file: "README.md", text: read("README.md") }]), []);
});
