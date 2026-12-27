// J-142 (ADR-0045 point 7): the proof verdict for a product's main, from its graph, PRDs, job files, records and the
// factory's enterprise mandates. Reads only; calls no model. Used by check-cli.ts and the gate's proof-post-cli.ts.
import { githubFileReader } from "../reviewer/review-run.ts";
import { githubApiCall, readRecords } from "../store/github-records.ts";
import { outcomeLines, parseProductJobs, jobFilePaths, prdFiles, PRODUCT_CHECKS, productStore, sourceCriteria } from "../build-job/product-jobs.ts";
import { readArchitectureMandates } from "../enterprise/architecture.ts";
import { readEnterpriseMandates } from "../enterprise/mandates.ts";
import { mandateOwners, readWaivers, waiversFor } from "../enterprise/waivers.ts";
import { notYetBuilt, proofVerdict, type ProofVerdict } from "./check.ts";
import { pursuedCriteria } from "../gate/proof-post.ts";
import { oneTestFindings } from "./one-test.ts";

export async function productVerdict(repository: string, token?: string, o: { allowRedForJob?: string } = {}): Promise<ProofVerdict & { findings: string[] }> {
  if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repository)) throw new Error("give the product repository, owner/name");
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
    mandates: [...readEnterpriseMandates(new URL("../../enterprise/", import.meta.url).pathname), ...readArchitectureMandates(new URL("../../adr/", import.meta.url).pathname)],
  });
  // J-153: a job's code pull request is judged without the criteria it pursues; its own tests prove them. J-195: and without
  // those that only wait to be built, or no job of an outcome with several could be the first to merge.
  const jobs = parseProductJobs(graph, readPrd);
  const allowRed = o.allowRedForJob ? new Set([...pursuedCriteria(jobs, o.allowRedForJob), ...await notYetBuilt(store, PRODUCT_CHECKS)]) : undefined;
  // J-166: the owner's waivers for this product.
  const now = new Date();
  const waived = waiversFor(readWaivers(new URL("../../enterprise/waivers.json", import.meta.url).pathname, mandateOwners(new URL("../../enterprise/", import.meta.url).pathname, new URL("../../adr/", import.meta.url).pathname)), repository, now);
  const v = await proofVerdict(store, PRODUCT_CHECKS, now, { waived, ...(allowRed ? { allowRed } : {}) });
  return { ...v, findings: await oneTestFindings(store) }; // J-155
}
