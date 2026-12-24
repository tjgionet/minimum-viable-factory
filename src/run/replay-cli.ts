// node src/run/replay-cli.ts   (PRODUCT=owner/name RUN=<run ID>; RECORDS_READ_TOKEN optional)
// J-404 (ADR-0008): replays one run from its product's records alone: state/runs.jsonl and state/traces/<file>, read
// from the records branch. Prints, for each intent, whether its brief and every call match the trace by hash. Exits 0
// when every intent matches, 1 otherwise. Reads only; calls no model.
import { RECORDS_BRANCH } from "../store/github-records.ts";
import { replayFromState } from "./replay.ts";

const product = process.env["PRODUCT"] ?? "";
const runId = process.env["RUN"] ?? process.argv[2] ?? "";
if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(product)) throw new Error("give PRODUCT=owner/name");
const token = process.env["RECORDS_READ_TOKEN"]?.trim();
const read = async (path: string) => {
  const res = await fetch(`https://raw.githubusercontent.com/${product}/${RECORDS_BRANCH}/state/${path}`, token ? { headers: { authorization: `Bearer ${token}` } } : {});
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${product}'s state/${path}`);
  return res.text();
};
const r = await replayFromState(read, runId);
if (!r.found) { console.log(`${runId} is not in ${product}'s records.`); process.exit(1); }
if (!r.recorded) { console.log(`${runId} has no stored content (a run from before J-404, or its artifact did not reach the gate): it cannot be replayed.`); process.exit(1); }
for (const i of r.intents) {
  const bad = i.calls.filter((c) => c.status !== "match");
  console.log(`${i.intentId}: brief ${i.brief}; ${i.calls.length - bad.length} of ${i.calls.length} call(s) match${bad.length ? ` (${bad.map((c) => `#${c.index} ${c.tool} ${c.status}`).join(", ")})` : ""}`);
}
const ok = r.intents.length > 0 && r.intents.every((i) => i.matched);
console.log(ok ? "replay: every intent matches its trace." : "replay: not every intent matches.");
process.exit(ok ? 0 : 1);
