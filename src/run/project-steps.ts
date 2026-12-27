// J-180 (ADR-0049 point 6; SETUP.md 5.3 and 5.4): what a project's repository needs before a paid run, and which of it is
// done, as GitHub reports it for a public repository. Reads only. Tests: tests/J-180.

export type StepId = "repository" | "starter-files" | "main-protected" | "gate-app" | "records-protected";
/** done is undefined when it cannot be told from here: GitHub does not say publicly where an app is installed. */
export interface Step { id: StepId; done: boolean | undefined }

const MAIN_RULES = ["pull_request", "deletion", "non_fast_forward"];
const RECORDS_RULES = ["creation", "update", "deletion", "non_fast_forward"];

/** In the order they are done: the records branch's rule names the gate app, so the app is installed first. */
export async function projectSteps(o: { fetch: (url: string, init?: any) => Promise<any>; repository: string; token?: string; gateApp?: boolean }): Promise<Step[]> {
  const headers = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) };
  const get = async (path: string): Promise<any> => {
    const res = await o.fetch(`https://api.github.com/repos/${o.repository}${path}`, { method: "GET", headers });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`GitHub answered ${res.status} about ${o.repository}`);
    return res.json();
  };
  const repository = await get("");
  if (repository === undefined || repository.private === true) {
    return [{ id: "repository", done: false }, { id: "starter-files", done: false }, { id: "main-protected", done: false }, { id: "gate-app", done: o.gateApp }, { id: "records-protected", done: false }];
  }
  const ruled = async (branch: string, needed: readonly string[]) => {
    const rules = await get(`/rules/branches/${branch}`);
    const types = new Set((Array.isArray(rules) ? rules : []).map((r: any) => r?.type));
    return needed.every((t) => types.has(t));
  };
  const [starter, main, records, state] = await Promise.all([
    get("/contents/.github/workflows/ci.yml?ref=main"), ruled("main", MAIN_RULES), ruled("factory-state", RECORDS_RULES),
    o.gateApp === undefined ? get("/branches/factory-state") : undefined,
  ]);
  return [
    { id: "repository", done: true },
    { id: "starter-files", done: starter !== undefined },
    { id: "main-protected", done: main },
    // Only the gate app creates the records branch, so the branch shows that the app is there.
    { id: "gate-app", done: o.gateApp ?? (state !== undefined ? true : undefined) },
    { id: "records-protected", done: records },
  ];
}
