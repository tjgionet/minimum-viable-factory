// J-212 (ADR-0052 point 2): which fault is searched for, and what is known of it. By default the newest follow-up of the
// project not yet searched for, and not dismissed; or one follow-up; or a job of the factory's own that mended a fault,
// whose story and change say best what was wrong. Tests: tests/J-212.
import { createHash } from "node:crypto";
import type { GraphStore } from "../store/graph-store.ts";
import { followUps, saysNothing, type FollowUp } from "../store/follow-ups.ts";
import { untoldFaults, variantSearches } from "../store/variant-searches.ts";
import type { FollowUpDecision } from "../console/answer.ts";

export interface Fault {
  fault: string;
  title: string;
  about: { label: string; content: string }[];
  /** J-225: where in the project's repository more of it can be read (src/search/seen.ts). */
  look?: { jobs: string[]; at: { commit: string; paths: string[] }[] };
}

/** What is known of a fault, as one hash: a fault that could not be told is asked about again only once this changes. */
export const knownOf = (f: Pick<Fault, "title" | "about">): string =>
  createHash("sha256").update(JSON.stringify([f.title, f.about.map((a) => [a.label, a.content])])).digest("hex");

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
/** The jobs, commits and test files the records name. They are checked, as git is given them. */
function lookOf(payloads: readonly Record<string, unknown>[]): NonNullable<Fault["look"]> {
  const jobs = new Set<string>(), at: { commit: string; paths: string[] }[] = [];
  for (const p of payloads) {
    const rules = Array.isArray(p["rules"]) ? p["rules"].map((r: any) => r?.path) : [];
    const paths = [...new Set(strings([...strings(p["failing"]), ...rules]))].filter((x) => /^tests\/J-[0-9]{1,6}\/[A-Za-z0-9._/-]+$/.test(x) && !x.includes(".."));
    for (const j of [p["job"], p["jobId"], ...paths.map((x) => x.split("/")[1])]) if (typeof j === "string" && /^J-[0-9]{1,6}$/.test(j)) jobs.add(j);
    if (typeof p["commit"] === "string" && /^[0-9a-f]{40}$/.test(p["commit"]) && paths.length > 0) at.push({ commit: p["commit"], paths });
  }
  return { jobs: [...jobs], at };
}

export async function nextFault(store: GraphStore, o: { product: string; decided: readonly FollowUpDecision[]; followUp?: string }): Promise<Fault | undefined> {
  const searched = new Set((await variantSearches(store)).map((s) => s.fault));
  const dismissed = new Set(o.decided.filter((d) => d.decision === "dismiss" && d.product.toLowerCase() === o.product.toLowerCase()).map((d) => d.followUp));
  const all = await followUps(store);
  // One found by a search is not searched for again: its fault has been.
  if (o.followUp !== undefined) {
    const f = all.find((x) => x.id === o.followUp);
    return f === undefined ? undefined : faultOf(store, f);
  }
  const untold = await untoldFaults(store);
  // J-228: runs that do not say why all tell the same, so one search is for all of them.
  const silent = all.some((x) => saysNothing(x) && searched.has(x.id));
  for (const f of all.filter((x) => x.rule !== "similar-fault" && !searched.has(x.id) && !dismissed.has(x.id) && !(silent && saysNothing(x))).reverse()) {
    const fault = await faultOf(store, f);
    // J-225: one that could not be told from what is known is not paid for again until more is.
    if (!untold.some((u) => u.fault === fault.fault && u.known === knownOf(fault))) return fault;
  }
  return undefined;
}

async function faultOf(store: GraphStore, f: FollowUp): Promise<Fault> {
  const nodes = (await Promise.all(f.triggers.map((t) => store.getNode(t)))).filter((n) => n !== undefined);
  return {
    fault: f.id, title: f.title,
    about: [
      { label: "what was seen", content: f.evidence.map((e) => e.text).join("\n") },
      ...nodes.reverse().map((n) => ({ label: `the record ${n.kind}, newest first`, content: JSON.stringify(n.payload, null, 1) })),
    ],
    look: lookOf(nodes.map((n) => n.payload ?? {})),
  };
}

/** A factory job's fault, from its story in the PRD and the change that mended it. */
export function jobFault(o: { job: string; prds: readonly string[]; change: string }): Fault | undefined {
  if (!/^J-[0-9]{1,6}$/.test(o.job)) return undefined;
  for (const text of o.prds) {
    const m = new RegExp(`^### ${o.job} (.*)$`, "m").exec(text);
    if (m === null) continue;
    const rest = text.slice(m.index + m[0].length);
    const end = rest.search(/^#{1,3} /m);
    return {
      fault: createHash("sha256").update(JSON.stringify(["factory-job", o.job])).digest("hex").slice(0, 32),
      title: `${o.job} ${m[1]!}`, about: [
        { label: "the job that mended it", content: (end < 0 ? rest : rest.slice(0, end)).trim() },
        { label: "the change that mended it", content: o.change },
      ],
    };
  }
  return undefined;
}
