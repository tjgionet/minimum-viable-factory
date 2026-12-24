// J-160 (ADR-0045; kit 0.19.0 tests_with_many_criteria): the owner, 2026-12-24, on J-159's finding that about 50 ADR
// criteria repeat word for word across ADRs: "I like the redundant criterion finding let's make sure we follow up".
// A test proves one criterion, so two ADR criteria naming the same test is a finding; each repeated criterion is kept
// in the one ADR that decides it and culled from the rest. ADR-0002-C2, which bundled three things, keeps only what its
// test checks; the owner's approval of an outcome becomes a criterion of ADR-0014, whose ADR-0014-C2 already holds the
// gate merge.
//   src/consistency/adr-mandates.ts adrMandateFindings reports each test named by more than one criterion, naming them.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { adrMandateFindings } from "../../src/consistency/adr-mandates.ts";

const ADR = (id: string, criteria: string) => `# ${id}: A decision\n\nStatus: Accepted.\n\n## Decision\n\n1. Something.\n\n## Criteria\n${criteria}\n`;
const T = '[test: tests/J-1/a.test.ts "a"]';

test("two criteria naming the same test is a finding, naming both", () => {
  const f = adrMandateFindings([
    { id: "ADR-0002", text: ADR("ADR-0002", `- ADR-0002-C1 Credentials scoped ${T}`) },
    { id: "ADR-0004", text: ADR("ADR-0004", `- ADR-0004-C1 Credentials scoped ${T}`) },
  ], () => true, () => 'test("a", () => {});');
  assert.ok(f.some((x) => /ADR-0002-C1/.test(x) && /ADR-0004-C1/.test(x) && /one test per criterion/.test(x)), f.join("\n"));
  const one = adrMandateFindings([{ id: "ADR-0002", text: ADR("ADR-0002", `- ADR-0002-C1 Credentials scoped ${T}`) }], () => true, () => 'test("a", () => {});');
  assert.deepEqual(one, []);
});

test("the factory's ADRs name each test once, and ADR-0002-C2 is only what its test checks", () => {
  const root = new URL("../../", import.meta.url);
  const adrs = readdirSync(new URL("adr/", root)).filter((f) => /^ADR-\d{4}-.*\.md$/.test(f))
    .map((f) => ({ id: f.slice(0, 8), text: readFileSync(new URL(`adr/${f}`, root), "utf8") }));
  const f = adrMandateFindings(adrs, (p) => existsSync(new URL(p, root)), (p) => (existsSync(new URL(p, root)) ? readFileSync(new URL(p, root), "utf8") : undefined));
  assert.deepEqual(f, []);
  const a2 = adrs.find((a) => a.id === "ADR-0002")!.text;
  assert.doesNotMatch(a2, /ADR-0002-C2 [^\n]*approved by the owner/);
  assert.match(adrs.find((a) => a.id === "ADR-0014")!.text, /^- ADR-0014-C\d+ [^\n]*owner's approval[^\n]*\[test: tests\/J-703\/approve\.test\.ts/m);
});
