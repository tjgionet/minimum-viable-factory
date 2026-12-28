// J-223: a result that is paid for is not lost for its size, or for one match left out.
//   src/search/variant-search.ts   what was found and not shown is named up to a limit, then counted; the pattern that matches
//     least is shown first; matches the answer leaves out are asked about once more
//   src/build-job/job-patch.ts     a large patch is packed, and stays short enough to hand to the gate's job
// No network. Locked once merged (ADR-0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { decodeJobPatch, encodeJobPatch, MAX_HANDED_OVER, MAX_PATCH_BYTES, type JobPatch } from "../../src/build-job/job-patch.ts";
import { SEARCH_CAPS, searchVariants, type Match } from "../../src/search/variant-search.ts";
import { checkSearch } from "../../src/store/variant-searches.ts";

const GAME = "acme/game";
const lines = (path: string, n: number): Match[] => Array.from({ length: n }, (_, i) => ({ repository: GAME, path, line: i + 1, text: "t" }));
/** A search whose patterns match these lines, with the agent's answers to the matches it is shown. */
async function search(found: Record<string, Match[]>, ...answers: { number: number; keep: boolean; reason: string }[][]) {
  const prompts: string[] = [];
  const r = await searchVariants({
    fault: "a".repeat(32), title: "a fault", about: [], places: [{ repository: GAME, commit: "c".repeat(40), files: 2 }],
    grep: async (p) => found[p], around: async (m) => `around ${m.path}:${m.line}`,
    call: (async (q: { prompt: string }) => {
      prompts.push(q.prompt);
      return { output: JSON.stringify(prompts.length === 1 ? { patterns: Object.keys(found).map((pattern) => ({ pattern, why: "w" })), matches: [] } : { patterns: [], matches: answers[prompts.length - 2] ?? [] }), tokens: 1, costUsd: 0 };
    }) as any,
  });
  return { r, prompts };
}
const say = (...numbers: number[]) => numbers.map((number) => ({ number, keep: false, reason: "no harm" }));
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

test("a search that matches thousands of lines still hands over a report that fits, and says how many it left", async () => {
  const total = 4443;
  const { r } = await search({ wide: lines("w.ts", total) }, say(...upTo(SEARCH_CAPS.shown)));
  assert.ok(r.ok, JSON.stringify(r).slice(0, 300));
  const { notShown } = r.report;
  assert.equal(notShown[0], `${GAME} w.ts:${SEARCH_CAPS.shown + 1}`);
  assert.equal(notShown.at(-1), `and ${total - SEARCH_CAPS.shown - (notShown.length - 1)} more`);
  assert.ok(Buffer.from(JSON.stringify(r.report)).toString("base64").length <= MAX_HANDED_OVER);
  assert.doesNotThrow(() => checkSearch(r.report));
});

test("what a narrow pattern finds is shown, however much another one matches", async () => {
  const { r, prompts } = await search({ wide: lines("w.ts", 500), narrow: lines("n.ts", 1) }, say(...upTo(SEARCH_CAPS.shown)));
  assert.ok(r.ok);
  assert.match(prompts[1]!, /around n\.ts:1\b/);
  assert.deepEqual(r.report.patterns.map((p) => p.pattern), ["wide", "narrow"]);
});

test("matches an answer leaves out are asked about once more, and only those", async () => {
  const some = await search({ p: lines("a.ts", 4) }, say(1, 3), say(2, 4));
  assert.ok(some.r.ok, JSON.stringify(some.r));
  assert.deepEqual(some.r.report.setAside.map((m) => m.line), [1, 2, 3, 4]);
  assert.equal(some.prompts.length, 3);
  assert.match(some.prompts[2]!, /2\. acme\/game a\.ts:2/);
  assert.doesNotMatch(some.prompts[2]!, /a\.ts:[13]\b/);
  const twice = await search({ p: lines("a.ts", 4) }, say(1, 3), say(2), say(4));
  assert.ok(!twice.r.ok && twice.r.reason === "bad_output" && /1 of the 4 matches/.test(twice.r.detail));
  assert.equal(twice.prompts.length, 3, "not a third time");
});

const patch = (content: string): JobPatch => ({ repository: GAME, job: "J-1", stage: "implementation", baseSha: "b".repeat(40), title: "J-1: code", files: [{ path: "src/a.ts", content }] });

test("a large patch reaches the gate whole, on one line that is short enough", () => {
  const code = Array.from({ length: 6000 }, (_, i) => `export const value${i} = compute(${i * 7919}, "é");\n`).join("");
  assert.ok(Buffer.from(JSON.stringify(patch(code))).toString("base64").length > 131_072 && Buffer.byteLength(code) < MAX_PATCH_BYTES, "too long for one variable as it is");
  const line = encodeJobPatch(patch(code));
  assert.ok(line.length <= MAX_HANDED_OVER && /^[A-Za-z0-9+/]+={0,2}$/.test(line));
  assert.deepEqual(decodeJobPatch(line), patch(code));
});

test("a patch that cannot fit is said to be too long, and a packed one is read as strictly as any other", async () => {
  assert.throws(() => encodeJobPatch(patch(randomBytes(200_000).toString("hex"))), /too long to hand over/);
  const { gzipSync } = await import("node:zlib");
  const packed = (v: unknown) => gzipSync(JSON.stringify(v)).toString("base64");
  assert.throws(() => decodeJobPatch(packed({ ...patch("a"), extra: 1 })), /exactly a job patch's fields/);
  assert.throws(() => decodeJobPatch(packed(patch("a".repeat(20_000_000)))), /not JSON/, "one that unpacks to far more than a patch may hold");
});
