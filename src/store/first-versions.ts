// J-249 (ADR-0058): the version its owner liked, once the gate has taken it as the product's first. Tests: tests/J-249.
import { randomUUID } from "node:crypto";
import type { CopiesReport } from "../measure/broken-copies.ts";
import type { GraphStore } from "./graph-store.ts";

export const FIRST_VERSION = "first-version";
export interface FirstVersion extends CopiesReport { job: string; at: string }

export async function recordFirstVersion(store: GraphStore, v: FirstVersion): Promise<void> {
  await store.addNode({ id: randomUUID(), graph: "exploration", kind: FIRST_VERSION, title: `${v.job}: the version the owner liked, at ${v.commit.slice(0, 7)}`, payload: { ...v } });
}
/** J-260: where a product names the broken copies of a job. Only a version its owner liked has them. */
export const copiesPath = (job: string) => `tests/${job}/broken-copies.json`;
/** J-260: which of the jobs are a liked version that the gate has not taken yet. has: whether the product's main has a file. */
export async function waitToBeTaken(store: GraphStore, jobs: Iterable<string>, has: (path: string) => Promise<boolean>): Promise<Set<string>> {
  const taken = new Set((await firstVersions(store)).map((v) => v.job)), out = new Set<string>();
  for (const j of jobs) if (!taken.has(j) && await has(copiesPath(j))) out.add(j);
  return out;
}
export async function firstVersions(store: GraphStore): Promise<FirstVersion[]> {
  return (await store.listNodes({ graph: "exploration", kind: FIRST_VERSION })).map((n) => n.payload as unknown as FirstVersion).sort((a, b) => a.at.localeCompare(b.at));
}
