// J-173 (ADR-0002, ADR-0007 point 4): the escalation issue nothing opened is culled. J-503 built one GitHub issue that
// listed every open escalation, and no live code called it. The console shows what waits for the owner (J-115).
//   src/escalation/ is gone; no code under src/ writes a GitHub issue. Comments on pull requests, which GitHub's API
//   also files under issues, stay.
//   src/tools/allowlist.ts enforceToolCall(call, store): a refused call is recorded as a finding (J-302).
// The owner removed tests/J-503 with this, and changed two assertions of J-302 (ADR-0041).
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";

const SRC = new URL("../../src/", import.meta.url);

test("no code of the factory opens or writes an issue", () => {
  assert.equal(existsSync(new URL("escalation/", SRC)), false);
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
  assert.ok(files.length > 50);
  for (const f of files) {
    const text = readFileSync(new URL(f, SRC), "utf8");
    assert.doesNotMatch(text, /factory-escalation|IssueClient/, f);
    assert.doesNotMatch(text, /\/issues(?:\/\$\{[^}]+\})?[`"']/, f);
  }
});
