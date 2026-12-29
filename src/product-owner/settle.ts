// J-236 (ADR-0025): a job's last revision settles its open challenges, as nothing reads its criteria again before it is built.
// The product owner answers each one: it changed the criteria, it kept them, with the reason, or it is the owner's to decide.
// The model proposes; code checks that every challenge has one answer, that what is called changed did change, and that a
// challenge naming a mandate is never kept. The gate checks it all again (src/gate/challenge-records.ts settle), and records it.
// Tests: tests/J-236.
export const SETTLED_HOW = ["changed", "kept", "owner"] as const;
export type SettledHow = (typeof SETTLED_HOW)[number];
/** The answer to one challenge. */
export interface Settled { challenge: string; job: string; how: SettledHow; reason: string }
/** One revision's answers, as the gate takes them. */
export interface Settlement { repository: string; outcome: string; settled: Settled[] }

/** The record of a challenge the product owner leaves to the owner, and why. */
export const FOR_OWNER_RECORD = "challenge-for-owner";
const MAX_REASON = 500;
const MAX_SETTLED = 200;

export const REVISER_LAST_RULES = [
  "The challenges numbered with \"last\" are on jobs nobody reviews again before they are built, so this answer settles them. Beside",
  "\"jobs\", give \"settled\": [{\"challenge\": <its last number>, \"how\": \"changed\" | \"kept\" | \"owner\", \"reason\": \"<one line>\"}], one for each.",
  "- changed: the job's new criteria settle it.",
  "- kept: nothing needs to change. Another criterion covers it, or the outcome does not need it: say which.",
  "- owner: only where the outcome says two things that cannot both be true, or leaves out a choice that people who use the",
  "  product would notice and that nothing in it settles. Say what is to be decided. What the outcome makes clear is never asked again.",
  "\"jobs\" holds only the jobs whose criteria change, and may be empty.",
].join("\n");

/** A challenge that names an enterprise requirement or an architecture decision: only the owner may leave it as it is. */
const NAMES_MANDATE = /\b(?:ER-[0-9]{3}|ADR-[0-9]{4})\b/;
const line = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= MAX_REASON && !/[\u0000-\u001f\u007f]/.test(v);
const isHow = (v: unknown): v is SettledHow => (SETTLED_HOW as readonly unknown[]).includes(v);

/** What is wrong with an answer to one challenge, if anything. changed: whether its job's criteria are other than those it was raised on. */
export function settledProblem(s: Pick<Settled, "how" | "reason">, c: { job: string; missing: string }, changed: boolean): string | undefined {
  if (!line(s.reason)) return `needs a reason of one line of at most ${MAX_REASON} characters`;
  if (s.how === "changed" && !changed) return `says that ${c.job}'s criteria settle it, and they did not change`;
  if (s.how === "kept" && NAMES_MANDATE.test(c.missing)) return "names a mandate, which only the owner may leave as it is: change the criteria, or leave it to the owner";
  return undefined;
}

/** Reads the model's answers to the last challenges, numbered from 1. revised: the jobs whose criteria it changes. */
export function readSettled(value: unknown, last: readonly { id: string; job: string; missing: string }[], revised: readonly string[]):
  { ok: true; settled: Settled[] } | { ok: false; detail: string } {
  if (!Array.isArray(value)) return { ok: false, detail: "\"settled\" must be a list, one entry for each last challenge" };
  const out = new Map<number, Settled>();
  for (const v of value as Record<string, unknown>[]) {
    const n = v?.["challenge"], how = v?.["how"], reason = v?.["reason"], c = last[Number(n) - 1];
    if (!Number.isInteger(n) || c === undefined) return { ok: false, detail: `settled names challenge ${JSON.stringify(n)}; the last ones are 1 to ${last.length}` };
    if (out.has(n as number)) return { ok: false, detail: `settled names challenge ${n} twice` };
    if (!isHow(how)) return { ok: false, detail: `settled challenge ${n}'s how is one of ${SETTLED_HOW.join(", ")}` };
    const wrong = settledProblem({ how, reason: reason as string }, c, revised.includes(c.job));
    if (wrong !== undefined) return { ok: false, detail: `settled challenge ${n} ${wrong}` };
    out.set(n as number, { challenge: c.id, job: c.job, how, reason: reason as string });
  }
  const none = last.flatMap((_, i) => (out.has(i + 1) ? [] : [i + 1]));
  if (none.length > 0) return { ok: false, detail: `settled leaves out challenge ${none.join(", ")}` };
  return { ok: true, settled: last.map((_, i) => out.get(i + 1)!) };
}

export const encodeSettlement = (s: Settlement): string => Buffer.from(JSON.stringify(s), "utf8").toString("base64");

/** Reads the settlement the revise job handed over. Anything not exactly one is refused. */
export function decodeSettlement(text: string): Settlement {
  const bad = (why: string): never => { throw new Error(`the settlement ${why}`); };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) bad("is not one base64 line");
  let v: any;
  try { v = JSON.parse(Buffer.from(text, "base64").toString("utf8")); } catch { bad("is not JSON"); }
  const keys = (x: unknown) => (typeof x === "object" && x !== null && !Array.isArray(x) ? Object.keys(x).sort().join() : "");
  if (keys(v) !== "outcome,repository,settled") bad("does not have exactly its fields");
  if (typeof v.repository !== "string" || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/.test(v.repository)) bad("names no repository");
  if (typeof v.outcome !== "string" || !/^outcomes\/[a-z0-9][a-z0-9-]{0,99}\.md$/.test(v.outcome)) bad("names no outcome");
  if (!Array.isArray(v.settled) || v.settled.length === 0 || v.settled.length > MAX_SETTLED) bad(`has not 1 to ${MAX_SETTLED} answers`);
  for (const s of v.settled) {
    if (keys(s) !== "challenge,how,job,reason" || !/^[0-9a-f-]{36}$/.test(String(s.challenge)) || !/^J-[0-9]{1,6}$/.test(String(s.job)) || !isHow(s.how) || !line(s.reason)) bad("has a malformed answer");
  }
  return v as Settlement;
}
