// J-212 (ADR-0052 point 2): which fault is searched for, and what is known of it. By default the newest follow-up of the
// project not yet searched for, and not dismissed; or one follow-up; or a job of the factory's own that mended a fault,
// whose story and change say best what was wrong. Tests: tests/J-212.
import { createHash } from "node:crypto";
import type { GraphStore } from "../store/graph-store.ts";
import { followUps } from "../store/follow-ups.ts";
import { variantSearches } from "../store/variant-searches.ts";
import type { FollowUpDecision } from "../console/answer.ts";

export interface Fault { fault: string; title: string; about: { label: string; content: string }[] }

export async function nextFault(store: GraphStore, o: { product: string; decided: readonly FollowUpDecision[]; followUp?: string }): Promise<Fault | undefined> {
  const searched = new Set((await variantSearches(store)).map((s) => s.fault));
  const dismissed = new Set(o.decided.filter((d) => d.decision === "dismiss" && d.product.toLowerCase() === o.product.toLowerCase()).map((d) => d.followUp));
  const all = await followUps(store);
  // One found by a search is not searched for again: its fault has been.
  const f = o.followUp !== undefined ? all.find((x) => x.id === o.followUp)
    : all.filter((x) => x.rule !== "similar-fault" && !searched.has(x.id) && !dismissed.has(x.id)).at(-1);
  if (f === undefined) return undefined;
  const nodes = (await Promise.all(f.triggers.map((t) => store.getNode(t)))).filter((n) => n !== undefined);
  return {
    fault: f.id, title: f.title,
    about: [
      { label: "what was seen", content: f.evidence.map((e) => e.text).join("\n") },
      ...nodes.reverse().map((n) => ({ label: `the record ${n.kind}, newest first`, content: JSON.stringify(n.payload, null, 1) })),
    ],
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
