// J-143 (ADR-0045 point 6, ADR-0047 point 1): every factory ADR is an architecture mandate written as criteria and
// concepts. A criterion names the tests that prove it ("[tests: tests/J-122/, tests/J-125/x.test.ts]"); the suite
// runs them, so CI fails when one fails. A concept is guidance. An ADR with neither is empty, a gap.
//   src/consistency/adr-mandates.ts
//     parseAdrMandate(id, text) -> { criteria: { id, text, tests }[], concepts: { id, text }[] } from "## Criteria"
//       ("- ADR-0039-C1 <text> [tests: <path>, …]") and "## Concepts" ("- ADR-0039-K1 <text>"); an ID not of this ADR
//       throws.
//     adrMandateFindings(adrs, exists) -> string[]: an ADR with neither criteria nor concepts; a criterion naming no
//       test, or a test path that does not exist.
//     makeup(m) -> "checkable" | "partly" | "guidance" | "empty".
//   src/consistency/repo.ts repoFindings includes them, so CI's consistency step holds every ADR to it.
// The last test reads the factory's own adr/. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { adrMandateFindings, makeup, parseAdrMandate } from "../../src/consistency/adr-mandates.ts";

const ADR = (body: string) => `# ADR-0039: A job's new tests must fail before its code\n\nStatus: Accepted.\n\n## Decision\n\n1. Something.\n${body}`;

test("an ADR is read as criteria, with the tests that prove them, and concepts", () => {
  const m = parseAdrMandate("ADR-0039", ADR("\n## Criteria\n- ADR-0039-C1 New tests fail before code [tests: tests/J-122/, tests/J-132/x.test.ts]\n\n## Concepts\n- ADR-0039-K1 The owner decides early passes\n"));
  assert.deepEqual(m.criteria, [{ id: "ADR-0039-C1", text: "New tests fail before code", tests: ["tests/J-122/", "tests/J-132/x.test.ts"] }]);
  assert.deepEqual(m.concepts, [{ id: "ADR-0039-K1", text: "The owner decides early passes" }]);
  assert.equal(makeup(m), "partly");
  assert.equal(makeup({ criteria: m.criteria, concepts: [] }), "checkable");
  assert.equal(makeup({ criteria: [], concepts: m.concepts }), "guidance");
  assert.equal(makeup({ criteria: [], concepts: [] }), "empty");
  assert.throws(() => parseAdrMandate("ADR-0039", ADR("\n## Criteria\n- ADR-0040-C1 x [tests: tests/J-1/]\n")), /ADR-0040-C1/);
});

test("an empty ADR, a criterion with no test, and a test that does not exist are findings", () => {
  const exists = (p: string) => p === "tests/J-122/";
  const f = adrMandateFindings([
    { id: "ADR-0001", text: ADR("") },
    { id: "ADR-0039", text: ADR("\n## Criteria\n- ADR-0039-C1 A [tests: tests/J-122/]\n- ADR-0039-C2 B\n- ADR-0039-C3 C [tests: tests/J-999/]\n") },
  ], exists);
  assert.ok(f.some((x) => /ADR-0001/.test(x) && /neither/.test(x)));
  assert.ok(f.some((x) => /ADR-0039-C2/.test(x) && /names no test/.test(x)));
  assert.ok(f.some((x) => /ADR-0039-C3/.test(x) && /tests\/J-999\//.test(x)));
  // Changed 2026-12-24 with the owner's yes (ADR-0041): one test per criterion (J-159, kit 0.19.0), so a criterion
  // naming a folder is a finding.
  assert.ok(f.some((x) => /ADR-0039-C1/.test(x) && /one test per criterion/.test(x)));
});

test("every factory ADR is written as criteria and concepts, and every criterion's tests exist", () => {
  const root = new URL("../../", import.meta.url);
  const adrs = readdirSync(new URL("adr/", root)).filter((f) => /^ADR-[0-9]{4}-.*\.md$/.test(f))
    .map((f) => ({ id: f.slice(0, 8), text: readFileSync(new URL(`adr/${f}`, root), "utf8") }));
  assert.deepEqual(adrMandateFindings(adrs, (p) => existsSync(new URL(p, root))), []);
  const withCriteria = adrs.filter((a) => parseAdrMandate(a.id, a.text).criteria.length > 0).length;
  assert.ok(withCriteria >= 30, `${withCriteria} ADRs have criteria`);
});
