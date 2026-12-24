// node src/proof/check-cli.ts   (PRODUCT=owner/name; RECORDS_READ_TOKEN optional)
// J-142 (ADR-0045 point 7): the proof check's verdict for a product's main, from its graph, PRDs, records and the
// factory's enterprise mandates. Prints what is not green and exits 1 if anything is. Reads only; calls no model.
import { githubFileReader } from "../reviewer/review-run.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { outcomeLines, parseProductJobs, jobFilePaths, prdFiles, PRODUCT_CHECKS, productStore, sourceCriteria } from "../build-job/product-jobs.ts";
import { readEnterpriseMandates } from "../enterprise/mandates.ts";
import { proofVerdict } from "./check.ts";

const repository = process.env["PRODUCT"] ?? process.argv[2] ?? "";
if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repository)) throw new Error("give the product repository, owner/name");
const token = process.env["RECORDS_READ_TOKEN"]?.trim();
const read = githubFileReader(globalThis.fetch as any, token);
const graph = await read(repository, "graph.md");
if (graph === undefined) throw new Error(`${repository} has no graph.md`);
const prds = new Map<string, string | undefined>();
for (const p of prdFiles(graph)) prds.set(p, await read(repository, p));
for (const p of jobFilePaths(graph, prds.values())) prds.set(p, await read(repository, p));
const snap = await readRecords(githubApiCall(globalThis.fetch as any, repository, token));
const readPrd = (p: string) => prds.get(p);
const store = await productStore(parseProductJobs(graph, readPrd), (f) => snap.texts.get(f), {
  lines: outcomeLines(graph, readPrd), criteria: sourceCriteria(graph, readPrd),
  mandates: readEnterpriseMandates(new URL("../../enterprise/", import.meta.url).pathname),
});
const v = await proofVerdict(store, PRODUCT_CHECKS, new Date());
for (const s of v.summary) console.log(`- ${s}`);
console.log(v.green ? `proof: green for ${repository}.` : `proof: not green for ${repository}: ${v.summary.length} item(s).`);
process.exit(v.green ? 0 : 1);
