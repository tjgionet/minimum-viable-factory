// J-241 (ADR-0058, ADR-0042, ADR-0029): what the reviewer answers one by one, listed by code: each entry of the outcome's map, and
// each pair of rules about the same thing. A plan of Pong passed with a 45° limit beside older jobs, not yet built, that said
// 70°: the reviewer had not been shown them. Pure. Tests: tests/J-241.
import { namedBy, type CriterionNode } from "../planning/criteria.ts";
import { readMap } from "../outcomes/map.ts";

export interface Item { id: string; text: string; kind: "settled" | "map" | "pair"; /** pair: the criterion under review, and the other. */ by?: string; other?: string }

const STOP = new Set("a an and any are as at be been both but by can does each every for from goes had has have if in into is it its left moves move moving no not of off on one only or other right same so some than that the their them then there they this those to two under until up when where which while whatever whose with within".split(" "));
const words = (s: string): string[] => (s.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => w.length > 1 && !STOP.has(w)).map((w) => w.replace(/(?:ing|ies|es|ed|s)$/, "").replace(/([^aeiou])\1$/, "$1"));
/** The numbers of a rule with the unit each is in. */
const amounts = (s: string): Map<string, Set<string>> => {
  const out = new Map<string, Set<string>>();
  for (const m of s.matchAll(/([0-9]+(?:\.[0-9]+)?)\s*(°|%|[a-z]+)/gi)) {
    const unit = m[2]!.toLowerCase().replace(/s$/, "").replace(/^degree$/, "°");
    out.set(unit, (out.get(unit) ?? new Set()).add(m[1]!));
  }
  return out;
};
const differ = (a: string, b: string): boolean => {
  const x = amounts(a), y = amounts(b);
  return [...x].some(([unit, ns]) => y.has(unit) && ![...ns].some((n) => y.get(unit)!.has(n)));
};

export const MAX_PAIRS = 70;
const PER_RULE = 4;

/**
 * The pairs to compare: for each rule under review, the rules most like it, of this plan and of every earlier one, built or
 * not. Rules that give different amounts in the same unit come first. A pair the plan itself links is left out.
 */
export function pairsToCompare(reviewed: readonly CriterionNode[], others: readonly CriterionNode[], max = MAX_PAIRS): { by: CriterionNode; other: CriterionNode }[] {
  const all = [...reviewed, ...others], of = new Map(all.map((c) => [c.id, new Set(words(`${c.text} ${c.subject ?? ""}`))]));
  const seen = new Map<string, number>();
  for (const s of of.values()) for (const w of s) seen.set(w, (seen.get(w) ?? 0) + 1);
  const weight = (w: string) => Math.log((all.length + 1) / seen.get(w)!);
  const size = (s: ReadonlySet<string>) => Math.sqrt([...s].reduce((n, w) => n + weight(w) ** 2, 0)) || 1;
  const replaced = new Set(all.flatMap((c) => c.replaces ?? []));
  const found: { by: CriterionNode; other: CriterionNode; score: number; rank: number }[] = [];
  reviewed.forEach((a, i) => {
    const mine = of.get(a.id)!;
    const near = [...others, ...reviewed.slice(0, i)].filter((b) => !replaced.has(b.id) && !namedBy(a).includes(b.id) && !namedBy(b).includes(a.id)).map((b) => {
      const theirs = of.get(b.id)!, shared = [...mine].filter((w) => theirs.has(w)).reduce((n, w) => n + weight(w) ** 2, 0) / (size(mine) * size(theirs));
      return { by: a, other: b, score: shared + (shared > 0.05 && differ(a.text, b.text) ? 0.25 : 0) };
    }).filter((p) => p.score > 0.15);
    found.push(...near.sort((x, y) => y.score - x.score).slice(0, PER_RULE).map((p, rank) => ({ ...p, rank })));
  });
  // Every rule's closest first, so that a limit leaves none without a pair.
  return found.sort((x, y) => x.rank - y.rank || y.score - x.score).slice(0, max).map(({ by, other }) => ({ by, other }));
}

/** Everything the reviewer answers, each with the ID its answer goes under. */
export function checklist(outcome: string, reviewed: readonly CriterionNode[], others: readonly CriterionNode[]): Item[] {
  const map = readMap(outcome);
  return [
    ...map.entries.map((e, i): Item => ({ id: `S${i + 1}`, kind: "settled", text: `${e.found} Decided: ${e.decided ?? "nothing yet"}` })),
    ...map.things.map((t, i): Item => ({ id: `M${i + 1}`, kind: "map", text: `${t.name}: ${t.controls}` })),
    ...pairsToCompare(reviewed, others).map((p, i): Item => ({ id: `P${i + 1}`, kind: "pair", text: `${p.by.id} "${p.by.text}" beside ${p.other.id} "${p.other.text}"`, by: p.by.id, other: p.other.id })),
  ];
}

const TEST_CHARS = 2_500, TESTS_CHARS = 60_000;
/** The locked tests of the older rules in the pairs, each cut out of its file: a rule is only as its test drives the product. */
export async function testsBeside(items: readonly Item[], index: readonly string[], read: (path: string) => Promise<string | undefined>): Promise<string> {
  const out: string[] = [];
  for (const id of new Set(items.flatMap((i) => (i.other === undefined ? [] : [i.other])))) {
    const path = index.find((l) => l.includes(`[${id}]`))?.split(" (job ")[0], source = path === undefined ? undefined : await read(path);
    const at = source?.indexOf(`[${id}]`) ?? -1;
    if (source === undefined || at < 0) continue;
    const start = Math.max(source.lastIndexOf("\ntest(", at), source.lastIndexOf("\nit(", at), 0), next = source.indexOf("\ntest(", at);
    out.push(`${id}, in ${path}:\n${source.slice(start, next < 0 ? undefined : next).trim().slice(0, TEST_CHARS)}`);
  }
  return out.join("\n\n").slice(0, TESTS_CHARS);
}

export interface Finding { job: string; missing: string; why: string; criterion?: number }

const one = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
/** What the reviewer's answers say: the challenges they hold, and the items they leave without a usable answer. */
export function readChecks(items: readonly Item[], checks: unknown, jobs: readonly string[], rules: ReadonlySet<string>): { challenges: Finding[]; unanswered: Item[] } {
  const given = typeof checks === "object" && checks !== null && !Array.isArray(checks) ? (checks as Record<string, unknown>) : {};
  const challenges: Finding[] = [], unanswered: Item[] = [];
  for (const item of items) {
    const answer = typeof given[item.id] === "string" ? one(given[item.id] as string) : "";
    if (item.kind === "pair") {
      const clash = /^(clash|same)\s*:\s*(.+)$/i.exec(answer);
      if (clash !== null) {
        const [job, place] = item.by!.split("#");
        challenges.push({ job: job!, criterion: Number(place), missing: `${item.by} and ${item.other} ${clash[1]!.toLowerCase() === "same" ? "say the same thing twice" : "cannot both hold"}`, why: clash[2]!.slice(0, 900) });
      } else if (!/^hold\b/i.test(answer)) unanswered.push(item);
      continue;
    }
    const missing = /^missing\s+(J-[0-9]+)\s*:\s*(.+)$/i.exec(answer);
    if (missing !== null && jobs.includes(missing[1]!)) {
      challenges.push({ job: missing[1]!, missing: `no rule for this entry of the outcome's map: ${item.text}`.slice(0, 900), why: missing[2]!.slice(0, 900) });
    } else if (!/^nothing to test\s*:\s*\S/i.test(answer) && !(answer.match(/\b(?:J-[0-9]+#[0-9]+|PRD-[0-9]+-C[0-9]+)\b/g) ?? []).some((id) => rules.has(id))) unanswered.push(item);
  }
  return { challenges, unanswered };
}
