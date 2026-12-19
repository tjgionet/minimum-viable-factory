// The gate waits out GitHub's temporary errors while it polls a pull request's checks, instead of failing the run.
// Live run 50516066530 (2026-12-19): GitHub answered 500 once when the gate read a revision PR's checks; the gate
// threw, so a revision that a model call had produced was left unmerged. A 5xx or a 429 means "ask again later":
// the merge stays pending and the next poll reads the checks again. Any other refusal still stops the run.
// Locked once merged: an implementation pull request may not change it (ADR-0005).
//
// Implementation: src/gate/product-writer.ts readCheckRuns(call, head), used by every gate writer that merges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readCheckRuns } from "../../src/gate/product-writer.ts";

const HEAD = "c".repeat(40);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("the check runs are read at the head commit", async () => {
  const seen: string[] = [];
  const runs = [{ name: "test", status: "completed", conclusion: "success" }];
  const r = await readCheckRuns(async (path: string) => { seen.push(path); return json(200, { total_count: 1, check_runs: runs }); }, HEAD);
  assert.deepEqual(r, { ok: true, runs });
  assert.deepEqual(seen, [`/commits/${HEAD}/check-runs?per_page=100`]);
});

test("a temporary GitHub error is a reason to wait, not to fail", async () => {
  for (const status of [500, 502, 503, 504, 429]) {
    const r = await readCheckRuns(async () => json(status, { message: "try later" }), HEAD);
    assert.equal(r.ok, false, String(status));
    assert.match((r as any).detail, new RegExp(String(status)));
  }
});

test("any other refusal still stops the run", async () => {
  for (const status of [401, 403, 404, 422]) {
    await assert.rejects(readCheckRuns(async () => json(status, {}), HEAD), String(status));
  }
});

test("every gate writer that merges reads checks through it, and maps a temporary error to pending", () => {
  for (const f of ["src/gate/product-writer.ts", "src/gate/job-writer.ts", "src/gate/revision-writer.ts"]) {
    const text = readFileSync(f, "utf8");
    assert.match(text, /readCheckRuns\(/, f);
    const direct = text.split("\n").filter((l) => l.includes("check-runs") && !l.includes("export async function readCheckRuns") && !/^\s*\/\//.test(l));
    const allowed = f.endsWith("product-writer.ts") ? 1 : 0;
    assert.ok(direct.length <= allowed, `${f} reads check runs directly: ${direct.join(" | ")}`);
    assert.match(text, /status: "pending"[^\n]*detail/, `${f} returns pending`);
  }
});
