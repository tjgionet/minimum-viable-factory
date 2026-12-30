// J-102: the product owner's run for one approved outcome (PRD-001; ADR-0022, ADR-0023, ADR-0012 rule 6).
// Reads the outcome from this repository's outcomes/, refuses one the product's graph already has, makes the one
// model call through a meter that enforces the run's caps, and returns the checked patch. The patch crosses to the
// gate's job as one base64 line, and the gate reads it back strictly: it trusts nothing an agent job hands it.
// Nothing here writes anywhere. Tests: tests/J-102/product-owner-workflow.test.ts.
import type { PlanningContext } from "../planning/locked-tests.ts";
import type { Constraint } from "../planning/constraints.ts";
import { CapReached, ModelCallError, type MeteredCall, type Model, type RunCaps } from "../run/run.ts";
import type { RunUsage } from "../store/graph-store.ts";
import { mapProblem } from "../outcomes/map.ts";
import { promisesProblem } from "../outcomes/promises.ts";
import { outcomeRepository, proposeJobs, type ProductPatch, type Proposal, type Refusal } from "./product-owner.ts";

export const PROPOSE_REFUSALS = {
  badOutcomePath: "bad_outcome_path",
  alreadyProposed: "already_proposed",
  capReached: "cap_reached",
  /** J-239 (ADR-0058): its rules are not mapped and settled. */
  notMapped: "not_mapped",
  /** J-247 (ADR-0058): it does not say what it promises. */
  notPromised: "not_promised",
} as const;
type ProposeRefusal = (typeof PROPOSE_REFUSALS)[keyof typeof PROPOSE_REFUSALS];

const OUTCOME_FILE = /^outcomes\/[a-z0-9][a-z0-9-]{0,99}\.md$/;
type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

/** A call that counts usage and refuses, before calling the model, once any cap is reached (ADR-0012 rule 6). */
export function meteredCall(model: Model, caps: RunCaps, now: () => Date, log: (line: string) => void = (l) => console.error(l)): { call: MeteredCall; usage: RunUsage } {
  const usage: RunUsage = { calls: 0, tokens: 0, costUsd: 0 };
  const call: MeteredCall = async (request) => {
    if (usage.calls >= caps.calls) throw new CapReached("calls");
    if (usage.tokens >= caps.tokens) throw new CapReached("tokens");
    if (now().getTime() >= caps.deadline.getTime()) throw new CapReached("deadline");
    usage.calls++;
    let r: Awaited<ReturnType<Model>>;
    try {
      r = await model(request);
    } catch (e) {
      if (e instanceof CapReached) usage.calls--; // The month's budget stopped it before it was made (J-194).
      // A failed call still counts what it cost, or is counted as unpriced, and says so in the log (kit E12).
      if (e instanceof ModelCallError) {
        if (e.usage !== undefined) {
          usage.tokens += e.usage.tokens;
          usage.costUsd = Math.round((usage.costUsd + e.usage.costUsd) * 1e9) / 1e9;
          log(`Failed model call: 1 call(s), ${e.usage.tokens} tokens, $${e.usage.costUsd.toFixed(4)} (${e.message.slice(0, 200)})`);
        } else {
          usage.unpricedCalls = (usage.unpricedCalls ?? 0) + 1;
          log(`Failed model call: 1 call(s), cost unknown (${e.message.slice(0, 200)})`);
        }
      }
      throw e;
    }
    usage.tokens += r.tokens;
    // Summed to the billionth of a dollar, so a run's cost does not drift with floating point (0.01 six times is 0.06).
    usage.costUsd = Math.round((usage.costUsd + r.costUsd) * 1e9) / 1e9;
    if (r.cacheReadTokens !== undefined) usage.cacheReadTokens = (usage.cacheReadTokens ?? 0) + r.cacheReadTokens;
    return r;
  };
  return { call, usage };
}

/** Whether the product's graph already has an Outcomes row for this factory outcome. */
export function alreadyProposed(graph: string | undefined, outcomeFile: string): boolean {
  if (graph === undefined) return false;
  return graph.split("\n").some((line) => {
    if (!line.trim().startsWith("|")) return false;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    return cells.length >= 3 && /^\[PRD-[0-9]+\]/.test(cells[0]!) && cells[cells.length - 1] === outcomeFile;
  });
}

/** Reads a product's graph.md from main through GitHub's API; undefined if it has none yet. */
export function githubGraphReader(fetch: Fetch): (repository: string) => Promise<string | undefined> {
  return async (repository) => {
    const res = await fetch(`https://api.github.com/repos/${repository}/contents/graph.md?ref=main`, {
      headers: { accept: "application/vnd.github.raw+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-product-owner" },
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`GitHub refused reading ${repository}'s graph.md (${res.status})`);
    return res.text();
  };
}

export function encodePatch(patch: ProductPatch): string {
  return Buffer.from(JSON.stringify(patch), "utf8").toString("base64");
}

/** Reads a patch handed over by the propose job. Anything not exactly a ProductPatch is refused. */
export function decodePatch(text: string): ProductPatch {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error("the patch is not one base64 line");
  let v: any;
  try {
    v = JSON.parse(Buffer.from(text, "base64").toString("utf8"));
  } catch {
    throw new Error("the patch is not JSON");
  }
  const str = (x: unknown) => typeof x === "string" && x !== "";
  const exactKeys = (o: unknown, keys: string[]) =>
    typeof o === "object" && o !== null && !Array.isArray(o) && JSON.stringify(Object.keys(o).sort()) === JSON.stringify([...keys].sort());
  if (!exactKeys(v, ["repository", "outcome", "baseGraphSha256", "title", "files"])) throw new Error("the patch does not have exactly a patch's fields");
  if (!str(v.repository) || !str(v.outcome) || !str(v.title)) throw new Error("the patch's repository, outcome or title is missing");
  if (v.baseGraphSha256 !== null && !(typeof v.baseGraphSha256 === "string" && /^[0-9a-f]{64}$/.test(v.baseGraphSha256))) {
    throw new Error("the patch's base graph hash is malformed");
  }
  if (!Array.isArray(v.files) || v.files.length === 0) throw new Error("the patch has no files");
  for (const f of v.files) {
    if (!exactKeys(f, ["path", "content"]) || !str(f.path) || typeof f.content !== "string") throw new Error("a file in the patch is malformed");
  }
  return v as ProductPatch;
}

export async function proposeForOutcome(o: {
  outcomeFile: string;
  readOutcome(file: string): string;
  factoryRepository: string;
  readGraph(repository: string): Promise<string | undefined>;
  /** The product's locked tests for the planning agent (J-123, ADR-0040); without it, one call as before. */
  planning?(repository: string): Promise<PlanningContext>;
  /** The constraints every product must keep (J-130, ADR-0044); without them, as before. */
  constraints?: readonly Constraint[];
  /** J-239: an outcome needs a settled map. */
  mapped?: boolean;
  /** J-247: and says what it promises. */
  promised?: boolean;
  model: Model;
  caps: RunCaps;
  now: () => Date;
}): Promise<
  | { ok: true; proposal: Proposal; patch: ProductPatch; usage: RunUsage }
  | { ok: false; reason: Refusal | ProposeRefusal; detail: string; usage: RunUsage }
> {
  const meter = meteredCall(o.model, o.caps, o.now);
  const refused = (reason: Refusal | ProposeRefusal, detail: string) => ({ ok: false as const, reason, detail, usage: { ...meter.usage } });
  if (!OUTCOME_FILE.test(o.outcomeFile)) return refused(PROPOSE_REFUSALS.badOutcomePath, `${o.outcomeFile} is not an outcome file in outcomes/`);
  const text = o.readOutcome(o.outcomeFile);
  const repository = outcomeRepository(text);
  const unmapped = o.mapped === true ? mapProblem(o.outcomeFile, text) : undefined;
  if (unmapped !== undefined) return refused(PROPOSE_REFUSALS.notMapped, `${o.outcomeFile} is not planned until its map is settled: ${unmapped}`);
  const unpromised = o.promised === true ? promisesProblem(o.outcomeFile, text) : undefined;
  if (unpromised !== undefined) return refused(PROPOSE_REFUSALS.notPromised, `${o.outcomeFile} is not planned until its promises are clear: ${unpromised}`);

  // The graph is read once: the same text decides "already proposed" and is the base the patch is built on.
  const graphs = new Map<string, Promise<string | undefined>>();
  const readGraph = (r: string) => {
    if (!graphs.has(r)) graphs.set(r, o.readGraph(r));
    return graphs.get(r)!;
  };
  if (repository !== undefined && repository.toLowerCase() !== o.factoryRepository.toLowerCase()) {
    if (alreadyProposed(await readGraph(repository), o.outcomeFile)) {
      return refused(PROPOSE_REFUSALS.alreadyProposed, `${repository}'s graph already has ${o.outcomeFile}`);
    }
  }
  try {
    const r = await proposeJobs({
      intentId: `outcome:${o.outcomeFile}`,
      outcome: { file: o.outcomeFile, text },
      factoryRepository: o.factoryRepository,
      // The gate checks the real installations again before it writes (src/gate/product-writer.ts).
      granted: repository === undefined ? [] : [repository],
      readGraph,
      call: meter.call,
      ...(o.planning && repository !== undefined && repository.toLowerCase() !== o.factoryRepository.toLowerCase() ? { planning: await o.planning(repository) } : {}),
      ...(o.constraints !== undefined ? { constraints: o.constraints } : {}),
      ...(o.mapped === true ? { covers: true } : {}),
    });
    if (!r.ok) return refused(r.reason, r.detail);
    return { ok: true, proposal: r.proposal, patch: r.patch, usage: { ...meter.usage } };
  } catch (e) {
    if (e instanceof CapReached) return refused(PROPOSE_REFUSALS.capReached, e.why);
    throw e;
  }
}
