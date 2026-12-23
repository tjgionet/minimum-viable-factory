// node src/measure/product-measures-cli.ts <owner/name>
// J-124: prints a product's workflow outcomes (kit WO1, WO2, WO4, WO5) over the last 30 days, from its main and its
// records, read with RECORDS_READ_TOKEN when set. Reads only; calls no model.
import { githubFileReader } from "../reviewer/review-run.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { parseProductJobs, prdFiles } from "../build-job/product-jobs.ts";
import { productMeasures } from "./product-measures.ts";
import { runSummary } from "./outcomes.ts";
import { criteriaWithoutTests, testsWithoutCriteria, undecidedPairsIn } from "../planning/gaps.ts";
import { productStore } from "../build-job/product-jobs.ts";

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

// J-128 (ADR-0042): the product graph's gaps.
const jobs = parseProductJobs(graph, (p) => prds.get(p));
const store = await productStore(jobs, (f) => snap.texts.get(f));
const noTest = await criteriaWithoutTests(store);
const orphans = await testsWithoutCriteria(store);
console.log(`Gaps: ${noTest.length} criterion(s) with no test${noTest.length ? ` (${noTest.slice(0, 20).join(", ")}${noTest.length > 20 ? ", …" : ""})` : ""}; ${orphans.length} test(s) with no criterion${orphans.length ? ` (${orphans.slice(0, 20).join(", ")})` : ""}.`);
// J-129 (ADR-0042 point 3): same-subject pairs no criterion has decided.
const pairs = await undecidedPairsIn(store);
console.log(`Undecided pairs: ${pairs.length}${pairs.length ? ` (${pairs.slice(0, 40).map((p) => `${p.by} ~ ${p.other}: ${p.subject}`).join("; ")}${pairs.length > 40 ? "; …" : ""})` : ""}.`);
