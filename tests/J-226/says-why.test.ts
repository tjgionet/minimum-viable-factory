// J-226 (ADR-0052 point 1, ADR-0008): a run whose work was refused says why in its record, so that its follow-up does.
//   src/run/run-ledger.ts  Ledger.cameTo(result), before finish(): if refused, "<reason>: <detail>" is the record's error
// Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { decodeRunRecord, endedBy, runLedger } from "../../src/run/run-ledger.ts";
import { followUps } from "../../src/store/follow-ups.ts";
import { MemoryGraphStore } from "../../src/store/memory.ts";

const NOW = new Date("2026-12-29T12:00:00Z");
async function ended(result: { ok: boolean; reason?: string; detail?: string }) {
  const lines: string[] = [];
  const l = runLedger({ model: (async () => ({ output: "", tokens: 1, costUsd: 0 })) as any, runId: "https://github.com/acme/factory/actions/runs/1/attempts/1#searcher",
    caps: { calls: 5, tokens: 1000, deadline: new Date("2026-12-29T13:00:00Z") }, now: () => NOW, write: (r) => { lines.push(r); } });
  await l.model({ prompt: "p", intentId: "i" } as any);
  l.cameTo(result);
  l.finish(endedBy(result));
  return decodeRunRecord(lines.at(-1)!);
}

test("a refused run's record says why, and its follow-up shows it", async () => {
  const r = await ended({ ok: false, reason: "bad_output", detail: "the answer\ndoes not sort 3 matches" });
  assert.deepEqual([r.endedBy, r.error], ["no-progress", "bad_output: the answer does not sort 3 matches"]);
  const s = new MemoryGraphStore();
  await s.recordRun(r);
  const [f] = await followUps(s);
  assert.match(f!.evidence[0]!.text, /bad_output: the answer does not sort 3 matches/);
});

test("a run at a limit says which work met it, one that is done says nothing, and a long reason still fits", async () => {
  const cap = await ended({ ok: false, reason: "cap_reached", detail: "calls" });
  assert.deepEqual([cap.endedBy, cap.error], ["cap", "cap_reached: calls"]);
  const done = await ended({ ok: true });
  assert.deepEqual([done.endedBy, done.error], ["frontier-empty", undefined]);
  assert.equal((await ended({ ok: false, reason: "r", detail: "x".repeat(2000) })).error!.length, 500);
});

test("every agent's command ends its record with why", () => {
  const src = new URL("../../src/", import.meta.url);
  const clis = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("-cli.ts")).map((f) => [f, readFileSync(new URL(f, src), "utf8")] as const).filter(([, t]) => t.includes("githubLedger("));
  assert.ok(clis.length >= 7);
  for (const [f, t] of clis) {
    assert.match(t, /\nledger\.cameTo\(result\);\nledger\.finish\(/, f);
  }
});
