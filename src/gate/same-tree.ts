// J-217 (ADR-0032 point 1): which run already tested exactly what main holds. The gate merges a pull request only while main
// is the commit it was built on, so its merge holds the files the pull request's checks ran on. Tests: tests/J-217.
import { PRODUCT_CHECK_TYPES } from "../build-job/product-jobs.ts";

type Call = (path: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>;
interface Commit { tree: { sha: string }; parents: { sha: string }[] }

/** The merged head whose passed checks speak for main at this commit; undefined when none does, or GitHub does not say. */
export async function testedAs(call: Call, main: string): Promise<string | undefined> {
  const read = async (path: string): Promise<any> => {
    const res = await call(path);
    if (!res.ok) throw new Error("GitHub did not answer");
    return res.json();
  };
  try {
    const merge = (await read(`/git/commits/${main}`)) as Commit;
    if (merge.parents.length !== 2) return undefined;
    const [before, head] = [merge.parents[0]!.sha, merge.parents[1]!.sha];
    if (((await read(`/git/commits/${head}`)) as Commit).tree.sha !== merge.tree.sha) return undefined;
    // Behind main, its checks would have run on it merged with something else.
    if ((await read(`/compare/${before}...${head}`)).status !== "ahead") return undefined;
    const runs = (await read(`/commits/${head}/check-runs?per_page=100`)).check_runs as { name: string; status: string; conclusion: string | null }[];
    const passed = Object.keys(PRODUCT_CHECK_TYPES).every((name) => {
      const named = runs.filter((r) => r.name === name);
      return named.length > 0 && named.every((r) => r.status === "completed" && r.conclusion === "success");
    });
    return passed ? head : undefined;
  } catch {
    return undefined;
  }
}
