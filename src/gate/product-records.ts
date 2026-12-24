// The gate writes a product's records (ADR-0022 points 3 and 6, ADR-0023 point 4, ADR-0004; PRD-002 J-202; PRD-001
// J-103, J-104). Records live on the product repository's records branch (src/store/github-records.ts says where and
// why); only the gate writes them, through the gate GitHub App, under the same guarantees as its other writers:
//   - never this factory repository, and never with an app installed on all repositories;
//   - a token limited to the one product repository (contents write, pull requests write, checks read);
//   - every append is a compare-and-swap on the branch head, and never overwrites.
// The product's jobs come from its graph.md and prd/ on main, read here by the gate itself; a record that names a job
// the graph does not have is refused (src/build-job/product-jobs.ts productStore).
// What the gate records, each in its own module, all through `append` below:
//   evidence for a merged job (src/gate/job-evidence.ts);
//   the reviewer's challenges, and the owner's dismissals (src/gate/challenge-records.ts).
// Tests: tests/J-106/product-records.test.ts.
import { gateAppClient, type GateAppOptions, type RepositoryClient } from "./product-writer.ts";
import { parseProductJobs, jobFilePaths, prdFiles, productStore, type ProductJob } from "../build-job/product-jobs.ts";
import { appendRecords, readRecords } from "../store/github-records.ts";
import type { GraphStore } from "../store/graph-store.ts";

/** The reason codes (ADR-0015). */
export const RECORDS_REFUSALS = {
  installedOnFactory: "installed_on_factory",
  allRepositories: "installed_on_all_repositories",
  factoryRepository: "factory_repository",
  notGranted: "repository_not_granted",
  badProductGraph: "bad_product_graph",
} as const;

const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A refusal: the reason code (ADR-0015) and what to do about it. Nothing was written. */
export class RecordsRefusal extends Error {
  readonly reason: string;
  constructor(reason: string, detail: string) {
    super(`${reason}: ${detail}`);
    this.reason = reason;
  }
}

/** The jobs with tests on a product repository's commit: a non-empty tests/<job>/ folder there (ADR-0025). */
export async function testedJobs(c: RepositoryClient, ref: string, jobIds: readonly string[]): Promise<Set<string>> {
  const tested = new Set<string>();
  for (const job of jobIds) {
    if (!/^J-[0-9]{1,6}$/.test(job)) continue;
    const res = await c.call(`${c.contentsPath(`tests/${job}`)}?ref=${encodeURIComponent(ref)}`);
    if (res.status === 404) continue;
    if (!res.ok) throw new Error(`GitHub refused reading tests/${job} (${res.status})`);
    const listing = await res.json();
    if (Array.isArray(listing) && listing.length > 0) tested.add(job);
  }
  return tested;
}

/** One product repository, as the gate reads it before it records anything: its main commit and its jobs. */
export interface ProductContext {
  repository: string;
  c: RepositoryClient;
  mainSha: string;
  jobs: ProductJob[];
}

export function productRecords(o: GateAppOptions) {
  const app = gateAppClient(o);

  /** Checks the app's installs and the repository, then reads the product's jobs from its main. */
  async function open(repository: string): Promise<ProductContext> {
    if (!REPOSITORY.test(repository)) throw new RecordsRefusal(RECORDS_REFUSALS.notGranted, `${JSON.stringify(repository)} is not owner/name`);
    if (same(repository, o.factoryRepository)) {
      throw new RecordsRefusal(RECORDS_REFUSALS.factoryRepository, "the gate never records into this factory repository; a product's records are in its own (ADR-0022)");
    }
    const g = await app.granted();
    if (!g.ok) throw new RecordsRefusal(g.reason, g.detail);
    if (!g.repositories.some((r) => same(r, repository))) throw new RecordsRefusal(RECORDS_REFUSALS.notGranted, `the gate GitHub App is not installed on ${repository}`);
    const c = await app.repositoryClient(repository);

    const main = await c.call("/git/ref/heads/main");
    if (!main.ok) throw new Error(`GitHub refused reading main (${main.status})`);
    const mainSha = ((await main.json()) as { object: { sha: string } }).object.sha;
    const graph = await c.read("graph.md", mainSha);
    if (graph === undefined) throw new RecordsRefusal(RECORDS_REFUSALS.badProductGraph, `${repository} has no graph.md`);
    try {
      const prds = new Map<string, string | undefined>();
      for (const path of prdFiles(graph.text)) prds.set(path, (await c.read(path, mainSha))?.text);
      for (const path of jobFilePaths(graph.text, prds.values())) prds.set(path, (await c.read(path, mainSha))?.text);
      return { repository, c, mainSha, jobs: parseProductJobs(graph.text, (p) => prds.get(p)) };
    } catch (e) {
      throw new RecordsRefusal(RECORDS_REFUSALS.badProductGraph, (e as Error).message);
    }
  }

  /** The product's store as it stands: its jobs, then its records. */
  async function store(ctx: ProductContext): Promise<GraphStore> {
    const snap = await readRecords(ctx.c.call);
    try {
      return await productStore(ctx.jobs, (f) => snap.texts.get(f));
    } catch (e) {
      throw new RecordsRefusal(RECORDS_REFUSALS.badProductGraph, `the product's records: ${(e as Error).message}`);
    }
  }

  /** Appends what `change` writes, as one commit on the records branch. A change that writes nothing commits nothing. */
  async function append<T>(ctx: ProductContext, message: string, change: (store: GraphStore) => Promise<T>,
    extraFiles?: (result: T) => { path: string; content: string }[]) {
    return appendRecords(ctx.c.call, {
      message,
      ...(extraFiles ? { extraFiles } : {}),
      open: async (read) => {
        try {
          return await productStore(ctx.jobs, read);
        } catch (e) {
          throw new RecordsRefusal(RECORDS_REFUSALS.badProductGraph, `the product's records: ${(e as Error).message}`);
        }
      },
      change,
    });
  }

  return { open, store, append, botLogin: app.botLogin };
}
