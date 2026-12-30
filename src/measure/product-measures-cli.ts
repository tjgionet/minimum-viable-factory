// node src/measure/product-measures-cli.ts <owner/name>
// J-124: prints a product's workflow outcomes (kit WO1, WO2, WO4, WO5) over the last 30 days, from its main and its
// records, read with RECORDS_READ_TOKEN when set. Reads only; calls no model.
import { githubFileReader } from "../reviewer/review-run.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { parseProductJobs, jobFilePaths, prdFiles } from "../build-job/product-jobs.ts";
import { productMeasures } from "./product-measures.ts";
import { runSummary } from "./outcomes.ts";
import { criterionColours, lineColours, criteriaWithoutPassingTests, criteriaWithoutTests, linesWithoutCriteria, testsNamingNoCriterion, testsWithoutCriteria, undecidedPairsIn } from "../planning/gaps.ts";
import { outcomeLines, PRODUCT_CHECKS, productStore, sourceCriteria } from "../build-job/product-jobs.ts";
import { metOutcomeIds } from "../proof/tree.ts";

const repository = process.argv[2] ?? "";
if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repository)) throw new Error("give the product repository, owner/name");
const token = process.env["RECORDS_READ_TOKEN"]?.trim();
const read = githubFileReader(globalThis.fetch as any, token);
const graph = await read(repository, "graph.md");
if (graph === undefined) throw new Error(`${repository} has no graph.md`);
const prds = new Map<string, string | undefined>();
for (const p of prdFiles(graph)) prds.set(p, await read(repository, p));
for (const p of jobFilePaths(graph, prds.values())) prds.set(p, await read(repository, p));
const snap = await readRecords(githubApiCall(globalThis.fetch as any, repository, token));
const m = await productMeasures(parseProductJobs(graph, (p) => prds.get(p)), (f) => snap.texts.get(f), new Date());
console.log(runSummary(m.outcomes));
console.log(`Resting on: ${m.runs} run record(s)${m.unpricedCalls ? ` (${m.unpricedCalls} call(s) with no reported cost)` : ""}; ${m.jobsWithCreation} job(s) with a recorded creation time.`);

// J-128 (ADR-0042): the product graph's gaps.
const jobs = parseProductJobs(graph, (p) => prds.get(p));
const store = await productStore(jobs, (f) => snap.texts.get(f), { lines: outcomeLines(graph, (p) => prds.get(p)) });
const noTest = await criteriaWithoutTests(store);
const orphans = await testsWithoutCriteria(store);
console.log(`Gaps: ${noTest.length} criterion(s) with no test${noTest.length ? ` (${noTest.slice(0, 20).join(", ")}${noTest.length > 20 ? ", …" : ""})` : ""}; ${orphans.length} test(s) with no criterion${orphans.length ? ` (${orphans.slice(0, 20).join(", ")})` : ""}.`);
// J-129 (ADR-0042 point 3): same-subject pairs no criterion has decided.
const pairs = await undecidedPairsIn(store);
console.log(`Undecided pairs: ${pairs.length}${pairs.length ? ` (${pairs.slice(0, 40).map((p) => `${p.by} ~ ${p.other}: ${p.subject}`).join("; ")}${pairs.length > 40 ? "; …" : ""})` : ""}.`);
// J-133 (ADR-0042 points 1 and 5): the tree outcome line -> criterion -> test -> evidence.
const list = (xs: string[]) => (xs.length ? ` (${xs.slice(0, 20).join(", ")}${xs.length > 20 ? ", …" : ""})` : "");
const noCriterion = await linesWithoutCriteria(store), unprovenCriteria = await criteriaWithoutPassingTests(store), untagged = await testsNamingNoCriterion(store);
console.log(`Tree: ${noCriterion.length} outcome line(s) no criterion serves${list(noCriterion)}; ${unprovenCriteria.length} criterion(s) no passing test names${list(unprovenCriteria)}; ${untagged.length} test file(s) naming no criterion${list(untagged)}.`);
// J-134: colours, each a count, then the red ones.
const count = <T extends string>(m: Map<string, T>) => [...m.values()].reduce((a, v) => a.set(v, (a.get(v) ?? 0) + 1), new Map<T, number>());
const cc = await criterionColours(store), lc = await lineColours(store);
const red = (m: Map<string, string>) => [...m].filter(([, v]) => v === "red").map(([k]) => k);
console.log(`Criteria: ${[...count(cc)].map(([k, n]) => `${n} ${k}`).join(", ")}${list(red(cc))}. Outcome lines: ${[...count(lc)].map(([k, n]) => `${n} ${k}`).join(", ")}${list(red(lc))}.`);
// J-136 (ADR-0045 point 4): outcomes met, from proven criteria (src/proof/tree.ts).
const met = await metOutcomeIds(store, PRODUCT_CHECKS, new Date());
const outcomesAll = (await store.listNodes({ graph: "prd", kind: "outcome" })).map((n) => n.id).sort();
console.log(`Outcomes met: ${met.length} of ${outcomesAll.length}${list(met)}.`);
// J-137: each enterprise mandate's status on this product.
{
  const { readEnterpriseMandates } = await import("../enterprise/mandates.ts");
  const { readArchitectureMandates } = await import("../enterprise/architecture.ts");
  const { mandateOwners, readWaivers, waiversFor } = await import("../enterprise/waivers.ts"); // J-166
  const { mandateStatus } = await import("../proof/tree.ts");
  const withMandates = await productStore(jobs, (f) => snap.texts.get(f), { lines: outcomeLines(graph, (p) => prds.get(p)), mandates: [...readEnterpriseMandates(new URL("../../enterprise/", import.meta.url).pathname), ...readArchitectureMandates(new URL("../../adr/", import.meta.url).pathname)] });
  const path = (p: string) => new URL(`../../${p}`, import.meta.url).pathname;
  const waived = waiversFor(readWaivers(path("enterprise/waivers.json"), mandateOwners(path("enterprise/"), path("adr/"))), repository, new Date());
  console.log(`Mandates: ${[...(await mandateStatus(withMandates, new Date(), waived))].map(([m, s]) => `${m} ${s}`).join(", ")}.`);
}
// J-148, J-138 (ADR-0047 point 6): per delivered job and per met outcome, over the last 30 days, from the jobs'
// creation (the product owner's work records).
{
  const { deliveryMeasures } = await import("./deliveries.ts");
  const { measureLines, measuresNow } = await import("./trust.ts"); // J-258
  const { outcomeMeasures, outcomeWorkflowOutcomes } = await import("./outcome-measures.ts");
  const { jobsCreatedAt } = await import("./deliveries.ts");
  const readPrd = (p: string) => prds.get(p);
  const created = await jobsCreatedAt(store);
  const timed = await productStore(jobs, (f) => snap.texts.get(f), { createdAt: created, lines: outcomeLines(graph, readPrd), criteria: sourceCriteria(graph, readPrd) });
  const end = new Date(), start = new Date(end.getTime() - 30 * 86_400_000);
  const d = await deliveryMeasures(timed, PRODUCT_CHECKS, start, end);
  console.log(`Delivered jobs (30 days): ${d.delivered}; WO1 median lead time ${d.leadTimeHours ?? "no value"} h; WO2 ${d.perWeek} per week; WO5 cost per delivered job ${d.costPerDelivered === null ? "no value" : `$${d.costPerDelivered}`}.`);
  for (const l of measureLines(await measuresNow(timed, PRODUCT_CHECKS, end))) console.log(`  ${l.id} ${l.name}: ${l.value}`);
  const w = await outcomeWorkflowOutcomes(timed, PRODUCT_CHECKS, start, end);
  console.log(`Met outcomes (30 days): ${w.met}; WO1 median lead time ${w.leadTimeHours ?? "no value"} h; WO2 ${w.perWeek} per week; WO5 cost per met outcome ${w.costPerMet === null ? "no value" : `$${w.costPerMet}`}.`);
  for (const m of await outcomeMeasures(timed, PRODUCT_CHECKS, end)) console.log(`  ${m.outcome}: ${m.metAt ? `met ${m.metAt.slice(0, 16)}Z, lead time ${m.leadTimeHours ?? "no value"} h` : "not met"}; ${m.jobs} job(s).`);
}
