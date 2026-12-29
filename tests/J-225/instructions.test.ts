// J-225 (ADR-0029): the searcher is told to say when it cannot tell what went wrong, and its tool lets it. The failure: shown
// only a test file's name, it searched for a placeholder "to be replaced after seeing the fault details"
// (https://github.com/tjgionet/minimum-viable-factory/actions/runs/52418260520). Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SEARCHER_INSTRUCTIONS, SEARCHER_TOOL } from "../../src/search/variant-search.ts";

test("the searcher is told to say that it cannot tell, and not to guess", () => {
  assert.match(SEARCHER_INSTRUCTIONS, /does not tell what went wrong, do not guess[\s\S]*cannot_tell to true[\s\S]*missing/);
  assert.match(SEARCHER_INSTRUCTIONS, /Nothing more is shown before you answer/);
  const schema = SEARCHER_TOOL.schema as { properties: Record<string, { type: string }>; required: string[] };
  assert.deepEqual([schema.properties["cannot_tell"]?.type, schema.properties["missing"]?.type], ["boolean", "string"]);
  assert.ok(["cannot_tell", "missing"].every((k) => schema.required.includes(k)));
});
