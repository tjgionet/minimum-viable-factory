// J-306 preflight (ADR-0015 rule 6, ADR-0019). Pure functions: the owner's script fetches GitHub's answer and passes the text here.
// It reads GitHub's answer, works out the subject GitHub sends for this repository, and refuses anything it does not recognise.
// Tests: tests/J-306/agent-access.test.ts.

export interface RepoIds {
  owner: string;
  ownerId: string;
  repo: string;
  repoId: string;
}

/** What GitHub's answer says about the subject format. Only the default immutable-ID form is recognised. */
export type SubjectFormat = { kind: "immutable-default" };

/** Reads GitHub's OIDC subject customization answer. Throws with a reason if it cannot read it or does not recognise it. */
export function parseSubjectTemplate(body: string): SubjectFormat {
  let answer: unknown;
  try {
    answer = JSON.parse(body);
  } catch {
    throw new Error("preflight cannot read GitHub's answer: it is not JSON");
  }
  if (typeof answer === "object" && answer !== null && (answer as { use_default?: unknown }).use_default === true) {
    return { kind: "immutable-default" };
  }
  throw new Error("preflight cannot tell the subject format from GitHub's answer (unknown format); it will not guess");
}

const ENVIRONMENT_PATTERN = /^[a-z][a-z-]*$/;

/** Builds the subject GitHub sends for an environment, in the immutable-ID form ADR-0015 describes. */
export function formatSubject(ids: RepoIds, environment: string): string {
  for (const [name, value] of Object.entries(ids)) {
    if (!/^[A-Za-z0-9._-]+$/.test(value)) throw new Error(`repository ${name} is missing or malformed`);
  }
  if (!ENVIRONMENT_PATTERN.test(environment)) throw new Error(`environment name is malformed: "${environment}"`);
  return `repo:${ids.owner}@${ids.ownerId}/${ids.repo}@${ids.repoId}:environment:${environment}`;
}

/** Parses GitHub's answer, then builds the expected subject. Refuses if the answer cannot be read or recognised. */
export function readExpectedSubject(body: string, ids: RepoIds, environment: string): string {
  parseSubjectTemplate(body);
  return formatSubject(ids, environment);
}
