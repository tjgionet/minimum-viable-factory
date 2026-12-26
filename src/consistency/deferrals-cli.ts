// `npm run check:deferrals` (J-114, ADR-0033): exits 1 if a deferral in PRD-001 was never revisited, or is due a
// revisit: the factory's proven jobs (graph.md) plus each product's (by the proof query over its public records, one
// product per repository named by an outcome in outcomes/) are REVISIT_EVERY or more above its count at its last
// revisit. A product that cannot be read fails the check: it never passes on a count it could not take.
import { readdirSync, readFileSync } from "node:fs";
import { productRepositories, productStarted } from "../outcomes/products.ts";
import { deferralProblems, factoryProvenCount, politeFetch, productProvenCount } from "./deferrals.ts";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const prd = read("prd/PRD-001-outcome-to-proven-software.md");
let proven = factoryProvenCount(read("graph.md"));
const counts = [`factory: ${proven}`];

const products = productRepositories(readdirSync(new URL("outcomes/", root)).filter((f) => f.endsWith(".md")).sort().map((f) => read(`outcomes/${f}`)));
for (const repository of products) {
  try {
    // J-152: the workflow's own read-only token, when CI gives it, so GitHub does not refuse unauthenticated reads.
    const token = process.env["GITHUB_TOKEN"]?.trim();
    // J-174: a product whose first jobs have not merged yet has no graph.md, and no jobs to count.
    const fetch = politeFetch(globalThis.fetch, { ...(token ? { token } : {}), wait: (ms) => new Promise((r) => setTimeout(r, ms)), attempts: 7 });
    if (!(await productStarted({ fetch, repository }))) { counts.push(`${repository}: not started`); continue; }
    const n = await productProvenCount({ fetch: globalThis.fetch, repository, now: new Date(), ...(token ? { token } : {}) });
    counts.push(`${repository}: ${n}`);
    proven += n;
  } catch (e) {
    console.log(`${repository}: its proven jobs could not be counted: ${(e as Error).message}`);
    process.exit(1);
  }
}

const problems = deferralProblems(prd, proven);
console.log(`Proven jobs: ${proven} (${counts.join(", ")}).`);
for (const p of problems) console.log(`${p.deferral}: ${p.rule}: ${p.message}`);
console.log(problems.length === 0 ? "Every deferral has been revisited within the last ten proven jobs." : `${problems.length} deferral(s) to revisit (ADR-0033).`);
process.exit(problems.length === 0 ? 0 : 1);
