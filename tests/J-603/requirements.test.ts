// J-603: Three requirements ship with version 1 (PRD-006, ADR-0016 rule 4).
// ER-001, ER-002 and ER-003 live in enterprise/ with an owner, a statement, and their own locked tests, which the
// test command runs. The gate's enforcement records each inherited requirement's result as evidence, so the proof
// query (J-201, J-602) keeps a job unproven while any of them fails.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryGraphStore } from "../../src/store/memory.ts";
// Changed 2026-12-24 with the owner's yes (ADR-0041): the per-job enforcement is gone (J-162, kit 0.20.0); each
// requirement is checked as itself on the product's main (J-137). The requirements' own files and tests stay.
import { readRequirements } from "../../src/enterprise/requirements.ts";

const ROOT = new URL("../../", import.meta.url).pathname;
const ENTERPRISE = join(ROOT, "enterprise");
const NOW = new Date("2026-06-01T12:00:00Z");
const CTX = { commit: "c".repeat(40), runLink: "https://github.com/tjgionet/minimum-viable-factory/actions/runs/1", now: NOW };

test("ER-001, ER-002 and ER-003 are in force in enterprise/, each with an owner, a statement, and its own tests", () => {
  const byId = new Map(readRequirements(ENTERPRISE).map((r) => [r.id, r]));
  for (const id of ["ER-001", "ER-002", "ER-003"]) {
    const r = byId.get(id);
    assert.ok(r, `${id} exists`);
    assert.equal(r.status, "in-force", id);
    assert.equal(r.scope, "every-job", id);
    assert.ok(r.owner.trim() !== "" && r.statement.length > 40, id);
    assert.ok(readdirSync(join(ENTERPRISE, id)).some((f) => f.endsWith(".test.ts")), `${id} has its own tests`);
  }
  assert.ok(existsSync(join(ENTERPRISE, "ER-003", "public-entrypoints.json")));
});

test("the test command runs the requirements' own tests", () => {
  const scripts = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  assert.match(scripts["test"] ?? "", /enterprise\/\*\*\/\*\.test\.ts/);
});

