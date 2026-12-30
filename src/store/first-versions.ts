// J-249 (ADR-0058): the version its owner liked, once the gate has taken it as the product's first. Tests: tests/J-249.
import { randomUUID } from "node:crypto";
import type { CopiesReport } from "../measure/broken-copies.ts";
import type { GraphStore } from "./graph-store.ts";

export const FIRST_VERSION = "first-version";
export interface FirstVersion extends CopiesReport { job: string; at: string }

export async function recordFirstVersion(store: GraphStore, v: FirstVersion): Promise<void> {
  await store.addNode({ id: randomUUID(), graph: "exploration", kind: FIRST_VERSION, title: `${v.job}: the version the owner liked, at ${v.commit.slice(0, 7)}`, payload: { ...v } });
}
export async function firstVersions(store: GraphStore): Promise<FirstVersion[]> {
  return (await store.listNodes({ graph: "exploration", kind: FIRST_VERSION })).map((n) => n.payload as unknown as FirstVersion).sort((a, b) => a.at.localeCompare(b.at));
}
