// J-112 (ADR-0032 point 5): the files changed on a product's main since a commit, from GitHub's compare API, for
// telling what in the records is stale (src/proof/stale.ts). Read-only. Anything it cannot tell for certain is
// undefined, never a guess: GitHub lists at most 300 files of a comparison, so a list that long may be cut.
// Tests: tests/J-112/changed-since.test.ts.
import type { RepoCall } from "./github-records.ts";
import type { ChangedSince } from "../proof/stale.ts";

const SHA = /^[0-9a-f]{7,40}$/;
const REF = /^[A-Za-z0-9._/-]{1,200}$/;
/** GitHub's compare API lists at most this many files. */
export const COMPARE_MAX_FILES = 300;

export function githubChangedSince(call: RepoCall, head: string): ChangedSince {
  if (!REF.test(head) || head.split("/").some((p) => p === "" || p === "." || p === "..")) throw new Error(`not a ref: ${JSON.stringify(head)}`);
  return async (commit) => {
    if (!SHA.test(commit)) return undefined;
    try {
      const res = await call(`/compare/${commit}...${head}`);
      if (res.status !== 200) return undefined;
      const body = (await res.json()) as { status?: unknown; files?: unknown };
      // "behind": main does not hold the commit's changes, so what changed since it cannot be told from here.
      if (!["ahead", "identical", "diverged"].includes(String(body?.status))) return undefined;
      if (!Array.isArray(body.files) || body.files.length >= COMPARE_MAX_FILES) return undefined;
      const out: string[] = [];
      for (const f of body.files as Record<string, unknown>[]) {
        if (typeof f?.["filename"] !== "string") return undefined;
        out.push(f["filename"]);
        if (typeof f["previous_filename"] === "string") out.push(f["previous_filename"]);
      }
      return out;
    } catch {
      return undefined;
    }
  };
}
