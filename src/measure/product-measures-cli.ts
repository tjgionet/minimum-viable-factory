// node src/measure/product-measures-cli.ts <owner/name>
// J-124: prints a product's workflow outcomes (kit WO1, WO2, WO4, WO5) over the last 30 days, from its main and its
// records, read with RECORDS_READ_TOKEN when set. Reads only; calls no model.
import { githubFileReader } from "../reviewer/review-run.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { parseProductJobs, prdFiles } from "../build-job/product-jobs.ts";
import { productMeasures } from "./product-measures.ts";
import { runSummary } from "./outcomes.ts";

const repository = process.argv[2] ?? "";
if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repository)) throw new Error("give the product repository, owner/name");
const token = process.env["RECORDS_READ_TOKEN"]?.trim();
const read = githubFileReader(globalThis.fetch as any, token);
const graph = await read(repository, "graph.md");
if (graph === undefined) throw new Error(`${repository} has no graph.md`);
const prds = new Map<string, string | undefined>();
for (const p of prdFiles(graph)) prds.set(p, await read(repository, p));
const snap = await readRecords(githubApiCall(globalThis.fetch as any, repository, token));
const m = await productMeasures(parseProductJobs(graph, (p) => prds.get(p)), (f) => snap.texts.get(f), new Date());
console.log(runSummary(m.outcomes));
console.log(`Resting on: ${m.runs} run record(s)${m.unpricedCalls ? ` (${m.unpricedCalls} call(s) with no reported cost)` : ""}; ${m.jobsWithCreation} job(s) with a recorded creation time.`);
