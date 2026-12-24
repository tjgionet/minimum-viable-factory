// J-159 (ADR-0045; kit 0.19.0): every factory ADR criterion names exactly one test, written
// `[test: tests/J-122/early-pass.test.ts "the exact test name"]`: one file, one test in it. A criterion naming a folder
// or more than one path (the old `[tests: …]` form), or a test name its file does not have, is a finding that says
// "one test per criterion".
//   src/consistency/adr-mandates.ts parseAdrMandate gives the criterion test: { path, name } for the new form (and keeps
//     tests: [path]); adrMandateFindings(adrs, exists, read?) checks the name with testNames when read is given.
//   src/consistency/repo.ts passes read, so CI's consistency step holds every ADR to it.
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { adrMandateFindings, parseAdrMandate } from "../../src/consistency/adr-mandates.ts";

const ADR = (body: string) => `# ADR-0039: A job's new tests must fail before its code\n\nStatus: Accepted.\n\n## Decision\n\n1. Something.\n${body}`;
const FILE = "tests/J-122/early-pass.test.ts";
const SOURCE = "test('the challenge keeps a job off the frontier', () => {});\nit('an it() test counts too', () => {});\n";
const exists = (p: string) => p === FILE || p === "tests/J-122/";
const read = (p: string) => (p === FILE ? SOURCE : undefined);

test("a criterion names one test: a file and a test name in it", () => {
  const m = parseAdrMandate("ADR-0039", ADR(`\n## Criteria\n- ADR-0039-C1 New tests fail before code [test: ${FILE} "the challenge keeps a job off the frontier"]\n`));
  assert.deepEqual(m.criteria[0]!.test, { path: FILE, name: "the challenge keeps a job off the frontier" });
  assert.deepEqual(m.criteria[0]!.tests, [FILE]);
  assert.equal(m.criteria[0]!.text, "New tests fail before code");
  assert.deepEqual(adrMandateFindings([{ id: "ADR-0039", text: ADR(`\n## Criteria\n- ADR-0039-C1 A [test: ${FILE} "an it() test counts too"]\n`) }], exists, read), []);
});

test("a folder, two paths, or a name the file does not have is a finding", () => {
  const f = adrMandateFindings([{ id: "ADR-0039", text: ADR(
    `\n## Criteria\n- ADR-0039-C1 A [tests: tests/J-122/]\n- ADR-0039-C2 B [tests: ${FILE}, tests/J-122/]\n- ADR-0039-C3 C [test: ${FILE} "no such test"]\n- ADR-0039-C4 D [test: tests/J-999/x.test.ts "a test"]\n`) }], exists, read);
  for (const id of ["ADR-0039-C1", "ADR-0039-C2", "ADR-0039-C3"]) assert.ok(f.some((x) => x.startsWith(id) && /one test per criterion/.test(x)), id);
  assert.ok(f.some((x) => x.startsWith("ADR-0039-C3") && /no such test/.test(x)));
  assert.ok(f.some((x) => x.startsWith("ADR-0039-C4") && /tests\/J-999\/x\.test\.ts/.test(x)));
});

test("every factory ADR criterion names exactly one test that exists", () => {
  const root = new URL("../../", import.meta.url);
  const adrs = readdirSync(new URL("adr/", root)).filter((f) => /^ADR-[0-9]{4}-.*\.md$/.test(f))
    .map((f) => ({ id: f.slice(0, 8), text: readFileSync(new URL(`adr/${f}`, root), "utf8") }));
  const rd = (p: string) => (existsSync(new URL(p, root)) ? readFileSync(new URL(p, root), "utf8") : undefined);
  assert.deepEqual(adrMandateFindings(adrs, (p) => existsSync(new URL(p, root)), rd), []);
  for (const a of adrs) for (const c of parseAdrMandate(a.id, a.text).criteria) assert.ok(c.test, `${c.id} names one test`);
  const repo = readFileSync(new URL("src/consistency/repo.ts", root), "utf8");
  assert.match(repo, /\? read\(p\) : undefined\)\), \/\/ J-159/, "the consistency check passes read");
});
