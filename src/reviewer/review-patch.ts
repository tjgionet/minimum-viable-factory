// J-103: the reviewer's result, handed from its model job to the gate's job as data (ADR-0004 point 3, ADR-0023
// point 5). The review job holds the model credential and no write access, so it only encodes what it reviewed and
// the challenges its checked output raised; the gate decodes it strictly, checks it again against the product's
// main, and records it (src/gate/challenge-records.ts). Tests: tests/J-106/challenge-records.test.ts.
import type { Challenge, ReviewedJob } from "./reviewer.ts";

export interface ReviewPatch {
  /** The product repository whose jobs were reviewed. */
  repository: string;
  /** The approved outcome in this repository's outcomes/ the jobs are for. */
  outcome: string;
  /** The product's PRD file the jobs were read from. */
  prd: string;
  /** The jobs the reviewer read, with the criteria it read. */
  jobs: ReviewedJob[];
  challenges: Challenge[];
}

const MAX_JOBS = 200;

export function encodeReviewPatch(patch: ReviewPatch): string {
  // J-199: a job read from a PRD can carry more, such as the lines its criteria serve; the gate reads those itself.
  const jobs = patch.jobs.map(({ id, title, criteria }) => ({ id, title, criteria }));
  return Buffer.from(JSON.stringify({ ...patch, jobs }), "utf8").toString("base64");
}

function exactKeys(o: unknown, keys: readonly string[]): o is Record<string, unknown> {
  return typeof o === "object" && o !== null && !Array.isArray(o) && JSON.stringify(Object.keys(o).sort()) === JSON.stringify([...keys].sort());
}
const str = (x: unknown): x is string => typeof x === "string" && x !== "";

/** Reads a review handed over by the review job. Anything not exactly a ReviewPatch is refused. */
export function decodeReviewPatch(text: string): ReviewPatch {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error("the review is not one base64 line");
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(text, "base64").toString("utf8"));
  } catch {
    throw new Error("the review is not JSON");
  }
  if (!exactKeys(v, ["repository", "outcome", "prd", "jobs", "challenges"])) throw new Error("the review does not have exactly a review's fields");
  if (!str(v["repository"]) || !str(v["outcome"]) || !str(v["prd"])) throw new Error("the review's repository, outcome or PRD is missing");
  const jobs = v["jobs"];
  if (!Array.isArray(jobs) || jobs.length === 0 || jobs.length > MAX_JOBS) throw new Error(`the review has 1 to ${MAX_JOBS} jobs`);
  for (const j of jobs) {
    if (!exactKeys(j, ["id", "title", "criteria"]) || !str(j["id"]) || typeof j["title"] !== "string" || !Array.isArray(j["criteria"])
      || !(j["criteria"] as unknown[]).every((c) => typeof c === "string")) {
      throw new Error("a job in the review is malformed");
    }
  }
  const challenges = v["challenges"];
  if (!Array.isArray(challenges)) throw new Error("the review's challenges are not a list");
  for (const c of challenges) {
    if (!(exactKeys(c, ["job", "missing", "why"]) || (exactKeys(c, ["job", "criterion", "missing", "why"]) && Number.isInteger(c["criterion"]))) || !str(c["job"]) || !str(c["missing"]) || !str(c["why"])) throw new Error("a challenge in the review is malformed");
  }
  return v as unknown as ReviewPatch;
}
