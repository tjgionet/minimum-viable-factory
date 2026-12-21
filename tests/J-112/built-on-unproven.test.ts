// J-112 (ADR-0032 point 4; kit E10): every job that transitively requires a job that was once proven and is no longer
// is flagged "built on unproven work", until the job it rests on is proven again. The flag is not a proof result: a
// flagged job whose own evidence passes stays proven. A job that was never proven flags nothing (the frontier never
// started what requires it). "Once proven": for every required check type, some proving test of the job has had a
// passing run of that type.
//   src/proof/stale.ts
//     builtOnUnproven(store, requiredChecks, now) -> Promise<Map<string, string[]>>: each flagged job, with the
//       once-proven, now unproven jobs it rests on, sorted by ID. Jobs not flagged are not in the map.
//   src/console/status.ts
//     JobStatus.builtOnUnproven: string[] (empty when not flagged)
//     renderStatus: a flagged job's element carries data-built-on="<ids, comma-separated>" and says
//       "built on unproven work" with the IDs; an unflagged job's element has no data-built-on.
// No network calls. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtOnUnproven } from "../../src/proof/stale.ts";
import { provenJobIds } from "../../src/proof/proven.ts";
import { renderStatus, statusFromRecords } from "../../src/console/status.ts";
import { FileGraphStore } from "../../src/store/file.ts";
import { C1, C2, CHECKS, job, NOW, RUN1, RUN2, RUN3, run, storeOf, T1, T2, T3, testOf } from "./fixture.ts";

const JOBS = [job("J-3", ["src/"]), job("J-4", ["src/"], ["J-3"]), job("J-5", ["src/"], ["J-4"]), job("J-6", ["src/"])];
const entries = (m: Map<string, string[]>) => [...m].sort(([a], [b]) => a.localeCompare(b));

test("J-3 failing flags J-4 and J-5, which require it, and the flag clears when J-3 passes again", async () => {
  const s = await storeOf(JOBS);
  for (const j of JOBS) await run(s, j.id, { at: T1, commit: C1, runLink: RUN1 });
  assert.deepEqual(entries(await builtOnUnproven(s, CHECKS, NOW)), []);

  await run(s, "J-3", { at: T2, commit: C2, runLink: RUN2, passed: false });
  assert.deepEqual(entries(await builtOnUnproven(s, CHECKS, NOW)), [["J-4", ["J-3"]], ["J-5", ["J-3"]]]);
  assert.deepEqual(await provenJobIds(s, CHECKS, NOW), ["J-4", "J-5", "J-6"], "the flag is not a proof result");

  await run(s, "J-4", { at: T2, commit: C2, runLink: RUN2, passed: false, checks: ["type_check"] });
  assert.deepEqual(entries(await builtOnUnproven(s, CHECKS, NOW)), [["J-4", ["J-3"]], ["J-5", ["J-3", "J-4"]]]);

  await run(s, "J-3", { at: T3, commit: C2, runLink: RUN3 });
  await run(s, "J-4", { at: T3, commit: C2, runLink: RUN3 });
  assert.deepEqual(entries(await builtOnUnproven(s, CHECKS, NOW)), []);
});

test("a job never proven flags nothing: not with no runs, failing runs, or only some check types passing", async () => {
  const s = await storeOf([job("J-1", ["src/"]), job("J-2", ["src/"], ["J-1"])]);
  assert.deepEqual(entries(await builtOnUnproven(s, CHECKS, NOW)), []);
  await run(s, "J-1", { at: T1, commit: C1, runLink: RUN1, passed: false });
  assert.deepEqual(entries(await builtOnUnproven(s, CHECKS, NOW)), []);
  await run(s, "J-1", { at: T2, commit: C2, runLink: RUN2, checks: ["integration"] });
  assert.deepEqual(entries(await builtOnUnproven(s, CHECKS, NOW)), [], "its type check never passed");
  await run(s, "J-1", { at: T3, commit: C2, runLink: RUN3, checks: ["type_check"] });
  assert.deepEqual(await provenJobIds(s, CHECKS, NOW), ["J-1"]);
});

test("a job challenged by an open finding after it was proven flags what requires it", async () => {
  const s = await storeOf([job("J-1", ["src/"]), job("J-2", ["src/"], ["J-1"])]);
  await run(s, "J-1", { at: T1, commit: C1, runLink: RUN1 });
  await s.addNode({ id: "F-1", graph: "exploration", kind: "finding", title: "a hole" });
  await s.addEdge({ src: "F-1", dst: "J-1", kind: "challenges" });
  assert.deepEqual(entries(await builtOnUnproven(s, CHECKS, NOW)), [["J-2", ["J-1"]]]);
});

test("the status page shows the flag", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "j112-")), "state");
  const f = await FileGraphStore.open(dir);
  for (const j of JOBS) await f.addNode({ id: j.id, graph: "prd", kind: "job", title: j.title });
  for (const j of JOBS) for (const r of j.requires) await f.addEdge({ src: j.id, dst: r, kind: "requires" });
  for (const j of JOBS) {
    await f.addNode({ id: testOf(j.id), graph: "exploration", kind: "test", title: testOf(j.id) });
    await f.addEdge({ src: testOf(j.id), dst: j.id, kind: "proves" });
    await run(f, j.id, { at: T1, commit: C1, runLink: RUN1 });
  }
  await run(f, "J-3", { at: T2, commit: C2, runLink: RUN2, passed: false });

  const source = {
    async stateFile(name: string) { const p = join(dir, name); return existsSync(p) ? readFileSync(p, "utf8") : undefined; },
    async actionsRuns() { return []; },
  };
  const s = await statusFromRecords(source, { repository: "tjgionet/tictactoe", requiredChecks: CHECKS, now: NOW });
  assert.deepEqual(s.jobs.map((j) => [j.id, j.builtOnUnproven]), [["J-3", []], ["J-4", ["J-3"]], ["J-5", ["J-3"]], ["J-6", []]]);

  const html = renderStatus(s);
  const flags = new Map([...html.matchAll(/data-job="([^"]+)"([^>]*)>/g)].map((m) => [m[1]!, /data-built-on="([^"]*)"/.exec(m[2]!)?.[1]]));
  assert.deepEqual([...flags], [["J-3", undefined], ["J-4", "J-3"], ["J-5", "J-3"], ["J-6", undefined]]);
  assert.match(html, /built on unproven work/);
});
