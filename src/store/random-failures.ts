// J-251 (ADR-0041 point 2): a test that both passed and failed on one commit of a product's main, in the product's records. It lets
// the test be mended as one that fails at random (src/gate/test-change-facts.ts), and is a follow-up (follow-ups.ts). Tests: tests/J-251.
import { randomUUID } from "node:crypto";
import { isTestPath } from "../build-job/job-patch.ts";
import type { GraphStore } from "./graph-store.ts";

export const RANDOM_FAILURE = "random-failure";
export interface RandomFailure { file: string; title: string; project: string; /** On main. */ commit: string; passed: number; failed: number; /** The job whose code it refused. */ job: string; pr: string; runLink: string; at: string }

export async function recordRandomFailure(store: GraphStore, f: RandomFailure): Promise<void> {
  if (!isTestPath(f.file) || !/^[0-9a-f]{40}$/.test(f.commit) || !(f.passed > 0 && f.failed > 0)) throw new Error("not a test that both passed and failed on one commit");
  await store.addNode({ id: randomUUID(), graph: "exploration", kind: RANDOM_FAILURE, title: `fails at random: ${f.title || f.file}`.slice(0, 200), payload: { ...f } });
}
export async function randomFailures(store: GraphStore): Promise<(RandomFailure & { id: string })[]> {
  return (await store.listNodes({ graph: "exploration", kind: RANDOM_FAILURE })).map((n) => ({ ...(n.payload as unknown as RandomFailure), id: n.id })).sort((a, b) => a.at.localeCompare(b.at));
}
