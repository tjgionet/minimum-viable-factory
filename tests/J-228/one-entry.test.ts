// J-228 (ADR-0052 point 1, ADR-0049): one fault is one entry in the owner's mailbox, however many follow-ups it left.
//   src/store/follow-ups.ts   byFault(followUps) -> lists of follow-ups, one list for each fault, oldest first;
//     saysNothing(followUp): a run that did not record why it was refused
//   src/console/mailbox.ts    an entry for each fault; an answer to one settles those known on that day
//   src/search/fault.ts       nextFault: runs that say nothing are searched for once
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { tellOwner, readMailbox } from "../../src/console/mailbox.ts";
import { nextFault } from "../../src/search/fault.ts";
import { byFault, followUps, saysNothing } from "../../src/store/follow-ups.ts";
import { replayState } from "../../src/store/records.ts";

const GAME = "acme/game", NOW = new Date("2026-12-30T12:00:00Z");
const USAGE = { calls: 1, tokens: 1, costUsd: 0.01 }, CAPS = { calls: 5, tokens: 1000, deadline: "2026-12-30T13:00:00.000Z" };
const run = (n: number, at: string, error?: string) => ({ runId: `https://github.com/acme/factory/actions/runs/${n}/attempts/1#searcher`, startedAt: at, endedAt: at, endedBy: "no-progress", usage: USAGE, caps: CAPS, ...(error === undefined ? {} : { error }) });
const search = (id: string, fault: string, at: string, ...lines: number[]) => ({ id, graph: "exploration", kind: "variant-search", title: "s", status: "open", payload: {
  fault, title: "t", searched: [{ repository: GAME, commit: "c".repeat(40), files: 1 }], patterns: [{ pattern: "p", why: "w" }], setAside: [], notShown: [], at,
  kept: lines.map((line) => ({ repository: GAME, path: "src/a.ts", line, text: `line ${line}`, reason: `reason ${line}` })) } });
const change = (id: string, at: string) => ({ id, graph: "exploration", kind: "test-change", title: "c", status: "open", payload: { pr: `https://github.com/${GAME}/pull/1`, commit: "c".repeat(40), at, rules: [{ path: `tests/${id}/a.ts`, rule: "own-unproven", evidence: "e" }] } });
const text = (op: string, key: string, list: object[]) => list.map((x) => JSON.stringify({ op, [key]: x }) + "\n").join("");
const files = (nodes: object[], runs: object[]): Record<string, string> => ({ "nodes.jsonl": text("node", "node", nodes), "runs.jsonl": text("run", "run", runs) });
const storeOf = (f: Record<string, string>) => replayState(async (name) => f[name]);
const box = async (f: Record<string, string>, decided: object[] = []) => (await readMailbox({
  list: async () => [GAME], budgets: async () => [{ product: GAME, monthlyUsd: 10, from: "2026-12", approvedBy: "owner", reason: "r", on: "2026-12-01" }],
  rules: async () => ({ mandates: [], owners: new Map(), waivers: [], followUps: decided as any }),
  open: () => ({ status: { stateFile: async (n: string) => f[n] ?? "", actionsRuns: async () => [], productFile: async () => undefined, hasTests: async () => false } }) as any,
  failed: (e) => { throw e; },
}, NOW));
const SILENT = [run(1, "2026-12-28T01:00:00.000Z"), run(2, "2026-12-28T02:00:00.000Z")];
async function world() {
  const first = (await followUps(await storeOf(files([], SILENT))))[0]!;
  return { first, f: files([search("s1", first.id, "2026-12-28T03:00:00.000Z", 7, 8), change("J-1", "2026-12-28T04:00:00.000Z")], SILENT) };
}

test("runs that do not say why, and what a search found like them, are one entry with the evidence of each", async () => {
  const { first, f } = await world();
  assert.equal((await followUps(await storeOf(f))).length, 5);
  const { entries } = await box(f);
  assert.equal(entries.length, 2);
  assert.equal(entries[0]!.subject, first.id);
  assert.match(entries[0]!.title, /, and 3 more like it$/);
  assert.match(entries[0]!.blocked, /One answer is for all of them/);
  const shown = entries[0]!.evidence.map((e) => e.text).join("\n");
  for (const words of ["reason 7", "reason 8", "line 8"]) assert.ok(shown.includes(words), words);
  assert.equal(entries[0]!.evidence.filter((e) => e.url?.includes("/actions/runs/")).length, 2);
  assert.doesNotMatch(entries[1]!.title, /more like it/);
});

test("runs that say different things stay apart, and one job's repeated failures are together", async () => {
  const said = await followUps(await storeOf(files([], [run(1, "2026-12-28T01:00:00.000Z", "bad_output: x"), run(2, "2026-12-28T02:00:00.000Z", "no_pattern: y")])));
  assert.deepEqual([byFault(said).length, said.some(saysNothing)], [2, false]);
  const streak = (job: string, n: number) => ({ id: `${job}${n}`, rule: "same-failure" as const, cause: `${job} from ${n}`, title: "t", triggers: [], evidence: [], at: "2026-12-28" });
  assert.deepEqual(byFault([streak("J-8", 1), streak("J-9", 2), streak("J-8", 3)]).map((g) => g.map((x) => x.id)), [["J-81", "J-83"], ["J-92"]]);
});

test("one answer settles what was known that day, and what is seen later comes back", async () => {
  const { first, f } = await world();
  const decided = [{ product: GAME, followUp: first.id, title: "t", decision: "dismiss", approvedBy: "owner", reason: "r", on: "2026-12-29" }];
  assert.deepEqual((await box(f, decided)).entries.map((e) => /J-1/.test(e.title)), [true]);
  const later = { ...f, "runs.jsonl": f["runs.jsonl"]! + text("run", "run", [run(3, "2026-12-30T01:00:00.000Z")]) };
  const back = (await box(later, decided)).entries;
  assert.equal(back.length, 2);
  assert.ok(back.every((e) => e.subject !== first.id && !/more like it/.test(e.title)));
});

test("an entry that only grew is not told again, but what was confirmed on the page before it grew is refused", async () => {
  const { f } = await world();
  const small = await box(files([], SILENT)), grown = await box({ ...f, "nodes.jsonl": f["nodes.jsonl"]!.split("\n")[0]! + "\n" });
  assert.equal(small.entries[0]!.key, grown.entries[0]!.key);
  assert.notEqual(small.entries[0]!.id, grown.entries[0]!.id);
  const sent: string[] = [];
  await tellOwner({ mailbox: grown, told: { read: async () => ({ keys: small.entries.map((e) => e.key), version: 1 }), write: async () => true }, send: async (s) => { sent.push(s); }, url: "https://x", log: () => {} });
  assert.deepEqual(sent, []);
});

test("runs that do not say why are searched for once", async () => {
  const next = async (f: Record<string, string>) => (await nextFault(await storeOf(f), { product: GAME, decided: [] }))?.title;
  assert.match((await next(files([], SILENT)))!, /searcher run/);
  const { first } = await world();
  assert.equal(await next(files([search("s1", first.id, "2026-12-28T03:00:00.000Z")], SILENT)), undefined);
});
