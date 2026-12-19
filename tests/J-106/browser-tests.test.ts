// J-106, ADR-0024: a product with a user interface is tested in a real browser, with Playwright.
// The testing agent writes Playwright tests (tests/<job>/*.spec.ts) for what a person sees or taps, and unit tests
// (tests/<job>/*.test.ts) for logic; either kind is a job's test file. Browser tests reach the app through the
// product's own `npm start`, on the port in the PORT variable, and leave screenshots. The implementer is told so,
// so that what it writes runs in a browser, served by `npm start`.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Implementation: src/build-job/job-patch.ts (TEST_FILE, checkJobPatch) and src/build-job/build-job.ts
// (TEST_WRITER_INSTRUCTIONS, IMPLEMENTER_INSTRUCTIONS).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkJobPatch, JOB_PATCH_REFUSALS, TEST_FILE, type JobPatch } from "../../src/build-job/job-patch.ts";
import { IMPLEMENTER_INSTRUCTIONS, TEST_WRITER_INSTRUCTIONS } from "../../src/build-job/build-job.ts";
import { BASE, FACTORY, PRODUCT } from "./fixture.ts";

const ctx = { factoryRepository: FACTORY, granted: [PRODUCT], anchors: ["index.html", "src/"] };
const tests = (paths: string[]): JobPatch => ({
  repository: PRODUCT, job: "J-2", stage: "tests", baseSha: BASE, title: "J-2: tests",
  files: paths.map((path) => ({ path, content: "import { test, expect } from '@playwright/test';\n" })),
});

test("a Playwright spec is a test file, and either kind makes a tests patch", () => {
  for (const p of ["tests/J-2/board.spec.ts", "tests/J-2/board.test.ts"]) assert.ok(TEST_FILE.test(p), p);
  for (const p of ["tests/J-2/board.ts", "tests/J-2/board.spec.js", "tests/J-2/spec.ts", "tests/J-2/board.spec.ts.bak", "tests/J-2/.spec.ts", "tests/J-2/.test.ts"]) {
    assert.ok(!TEST_FILE.test(p), p);
  }
  assert.deepEqual(checkJobPatch(tests(["tests/J-2/board.spec.ts"]), ctx), { ok: true });
  assert.deepEqual(checkJobPatch(tests(["tests/J-2/board.spec.ts", "tests/J-2/rules.test.ts", "tests/J-2/helpers/page.ts"]), ctx), { ok: true });
  const r = checkJobPatch(tests(["tests/J-2/helpers/page.ts"]), ctx);
  assert.deepEqual([r.ok, (r as any).reason], [false, JOB_PATCH_REFUSALS.noTestFile], "a helper alone is not a test");
});

test("the testing agent is told to test what a person sees or taps in a real browser, with Playwright", () => {
  const t = TEST_WRITER_INSTRUCTIONS;
  for (const phrase of ["Playwright", "@playwright/test", ".spec.ts", ".test.ts", "npm start", "PORT", "page.screenshot", "boundingBox"]) {
    assert.ok(t.includes(phrase), `the test writer's instructions name ${phrase}`);
  }
  assert.doesNotMatch(t, /no packages from npm/i, "browser tests import @playwright/test, the product's own dev dependency");
});

test("the implementer is told its page must load in a browser, served by npm start on PORT", () => {
  const i = IMPLEMENTER_INSTRUCTIONS;
  for (const phrase of ["npm start", "PORT", "browser", "Playwright"]) assert.ok(i.includes(phrase), `the implementer's instructions name ${phrase}`);
  assert.ok(i.includes("package.json"), "it still may not write package.json");
});
