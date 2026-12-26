// J-114 (ADR-0033; kit H2 and SPEC section 12): PRD-001's deferrals are revisited by a check, not by memory. A
// deferral is due a revisit when it was never revisited, or when the factory and its products have proven
// REVISIT_EVERY more jobs than at its last revisit. The check enforces only that a person looked; what the look
// decides stays theirs. Tests: tests/J-114/deferrals.test.ts.
import { parseProductJobs, jobFilePaths, prdFiles, PRODUCT_CHECKS, productStore } from "../build-job/product-jobs.ts";
import { githubStateReader } from "../store/github-raw.ts";
import { RECORDS_BRANCH } from "../store/github-records.ts";
import { STATE_FILES, type StateFile } from "../store/records.ts";
import { provenJobIds } from "../proof/proven.ts";

export const REVISIT_EVERY = 10;

export interface Deferral {
  deferred: string;
  kit: string;
  lastRevisited: string;
  provenThen?: number;
}

export interface DeferralProblem {
  deferral: string;
  rule: "never_revisited" | "overdue";
  message: string;
}

const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

/** The rows of the table whose header starts "| Deferred | Kit |". Throws when there is none, or it lacks the revisit columns. */
export function deferralRows(prd: string): Deferral[] {
  const lines = prd.split(/\r?\n/);
  const at = lines.findIndex((l) => /^\|\s*Deferred\s*\|\s*Kit\s*\|/.test(l));
  if (at < 0) throw new Error("no deferral table (a header starting \"| Deferred | Kit |\")");
  const header = cells(lines[at]!);
  const revisited = header.indexOf("Last revisited");
  const then = header.indexOf("Proven jobs then");
  if (revisited < 0 || then < 0) throw new Error("the deferral table has no \"Last revisited\" and \"Proven jobs then\" columns");
  const rows: Deferral[] = [];
  for (let i = at + 2; i < lines.length && lines[i]!.trim().startsWith("|"); i++) {
    const c = cells(lines[i]!);
    const count = c[then] ?? "";
    rows.push({
      deferred: c[0] ?? "", kit: c[1] ?? "", lastRevisited: c[revisited] ?? "",
      ...(/^\d+$/.test(count) ? { provenThen: Number(count) } : {}),
    });
  }
  return rows;
}

/** Each deferral that was never revisited, or is due a revisit at this count of proven jobs. */
export function deferralProblems(prd: string, provenNow: number): DeferralProblem[] {
  const out: DeferralProblem[] = [];
  for (const d of deferralRows(prd)) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(d.lastRevisited) || d.provenThen === undefined) {
      out.push({ deferral: d.deferred, rule: "never_revisited", message: "no recorded revisit: a date and its record under Last revisited, and the count under Proven jobs then" });
    } else if (provenNow - d.provenThen >= REVISIT_EVERY) {
      out.push({
        deferral: d.deferred, rule: "overdue",
        message: `last revisited at ${d.provenThen} proven jobs; ${provenNow} are proven now, ${REVISIT_EVERY} or more since. Revisit it, with its sign of a gap, and record the count.`,
      });
    }
  }
  return out;
}

/** The rows of graph.md's Jobs table whose Status starts with "delivered" (J-148, ADR-0047), or "proven" before. */
export function factoryProvenCount(graph: string): number {
  const lines = graph.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === "## Jobs");
  if (at < 0) throw new Error("graph.md has no Jobs section");
  let n = 0;
  for (let i = at + 1; i < lines.length && !lines[i]!.startsWith("## "); i++) {
    const c = cells(lines[i]!);
    if (/^J-\d+$/.test(c[0] ?? "") && /^(?:delivered|proven)\b/.test(c[4] ?? "")) n++;
  }
  return n;
}

type Fetch = (url: string, init?: any) => Promise<any>;

/** J-152: reads with a token when given, and tries a 429, 502, 503 or 504 again after 2 s, then 4 s. */
export function politeFetch(fetch: Fetch, o: { token?: string; wait: (ms: number) => Promise<void>; attempts?: number }): Fetch {
  const attempts = o.attempts ?? 3;
  return (async (url: string, init: { method?: string; headers?: Record<string, string> } = {}) => {
    const headers = { ...(init.headers ?? {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) };
    let res = await fetch(url, { ...init, headers });
    for (let i = 1; i < attempts && [429, 502, 503, 504].includes(res.status); i++) {
      await o.wait(2000 * 2 ** (i - 1));
      res = await fetch(url, { ...init, headers });
    }
    return res;
  }) as Fetch;
}

/** J-168: seven tries wait 2, 4, 8, 16, 32 and 64 s, about two minutes in all, before a read is given up. */
const READ_ATTEMPTS = 7;

/** A public product's proven jobs, by the proof query over its graph and records, read with plain GETs. */
export async function productProvenCount(o: { fetch: Fetch; repository: string; now: Date; token?: string; wait?: (ms: number) => Promise<void> }): Promise<number> {
  o = { ...o, fetch: politeFetch(o.fetch, { ...(o.token ? { token: o.token } : {}), attempts: READ_ATTEMPTS, wait: o.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms))) }) };
  // githubStateReader checks the repository's form; it reads only state/ files, so the graph is read alongside it.
  const state = githubStateReader({ fetch: o.fetch, repository: o.repository, ref: RECORDS_BRANCH });
  const file = async (path: string) => {
    const res = await o.fetch(`https://raw.githubusercontent.com/${o.repository}/HEAD/${path}`, { method: "GET" });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${o.repository}'s ${path}`);
    return String(await res.text());
  };
  const graph = await file("graph.md");
  const prds = new Map<string, string>();
  for (const p of prdFiles(graph)) prds.set(p, await file(p));
  for (const p of jobFilePaths(graph, prds.values())) prds.set(p, await file(p));
  const texts = new Map<StateFile, string | undefined>();
  for (const f of STATE_FILES) texts.set(f, await state(f));
  const store = await productStore(parseProductJobs(graph, (p) => prds.get(p)), (f) => texts.get(f));
  return (await provenJobIds(store, PRODUCT_CHECKS, o.now)).length;
}
