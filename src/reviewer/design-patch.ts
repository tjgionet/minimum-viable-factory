// J-109 (ADR-0026): what the design reviewer's job hands the gate's job: the reviews of one run, as data. The gate
// decodes it strictly, checks it again against the product's records, and records it (src/gate/design-records.ts).
// Tests: tests/J-109/design-run.test.ts.
export interface DesignReviewPatch {
  repository: string;
  outcome: string;
  reviews: { job: string; runLink: string; findings: { what: string; why: string }[] }[];
}

const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const OUTCOME_FILE = /^outcomes\/[a-z0-9][a-z0-9-]{0,99}\.md$/;
const JOB_ID = /^J-[0-9]{1,6}$/;
const MAX_REVIEWS = 100;
const exactKeys = (o: unknown, keys: string[]) =>
  typeof o === "object" && o !== null && !Array.isArray(o) && JSON.stringify(Object.keys(o).sort()) === JSON.stringify([...keys].sort());
const str = (x: unknown): x is string => typeof x === "string" && x !== "";

export function encodeDesignPatch(patch: DesignReviewPatch): string {
  return Buffer.from(JSON.stringify(patch), "utf8").toString("base64");
}

/** The patch, or throws on anything that is not exactly one. The gate checks the findings' text again as it records. */
export function decodeDesignPatch(text: string): DesignReviewPatch {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error("the design review is not one base64 line");
  let v: any;
  try {
    v = JSON.parse(Buffer.from(text, "base64").toString("utf8"));
  } catch {
    throw new Error("the design review is not JSON");
  }
  if (!exactKeys(v, ["repository", "outcome", "reviews"])) throw new Error("the design review does not have exactly its fields");
  if (!str(v.repository) || !REPOSITORY.test(v.repository)) throw new Error("the design review's repository is not owner/name");
  if (!str(v.outcome) || !OUTCOME_FILE.test(v.outcome)) throw new Error("the design review's outcome is not a file in outcomes/");
  if (!Array.isArray(v.reviews) || v.reviews.length === 0 || v.reviews.length > MAX_REVIEWS) throw new Error("the design review has no reviews, or too many");
  for (const r of v.reviews) {
    if (!exactKeys(r, ["job", "runLink", "findings"]) || !str(r.job) || !JOB_ID.test(r.job) || !str(r.runLink) || !Array.isArray(r.findings)) {
      throw new Error("a review in the design review is malformed");
    }
    for (const f of r.findings) {
      if (!exactKeys(f, ["what", "why"]) || typeof f.what !== "string" || typeof f.why !== "string") throw new Error("a finding in the design review is malformed");
    }
  }
  return v as DesignReviewPatch;
}
