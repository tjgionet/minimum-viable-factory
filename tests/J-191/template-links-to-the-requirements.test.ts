// J-191 (ADR-0016, ADR-0044): a new project's repository says where the requirements it must keep are. It links to them
// and repeats none, since the copy would go stale. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { REPOSITORY } from "../../src/config.ts";
import { factoryConstraints } from "../../src/planning/constraints.ts";

const ROOT = new URL("../../", import.meta.url);

test("the template's README links to the enterprise requirements and the decisions, and repeats none", () => {
  const text = readFileSync(new URL("product-template/README.md", ROOT), "utf8");
  for (const folder of ["enterprise", "adr"]) assert.ok(text.includes(`(https://github.com/${REPOSITORY}/tree/main/${folder})`), folder);
  for (const c of factoryConstraints(ROOT)) assert.ok(!text.includes(c.id) && !text.includes(c.text), c.id);
});
