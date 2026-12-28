// J-179 (ADR-0049 points 1, 2 and 7): everything that waits for the owner, in every project, computed by code from the
// records and the repositories. A project that cannot be read is named and does not hide the others. Tests: tests/J-179.
import { createHash } from "node:crypto";
import { productRecords, type StatusSource } from "./status.ts";
import { ALLOWED, parseFollowUps, type AnswerKind, type FollowUpDecision, type Question } from "./answer.ts";
import { followUps } from "../store/follow-ups.ts";
import type { ChatLedger } from "./chat-budget.ts";
import { bindsProducts, parseOnProducts, parseRequirement, requirementOwner, type EnterpriseMandate } from "../enterprise/mandate-text.ts";
import { parseWaivers, waiversFor, type MandateWaiver } from "../enterprise/waiver-text.ts";
import { factoryFiles } from "./factory-files.ts";
import { mandateStatus } from "../proof/tree.ts";
import { monthBudget, type BudgetApproval } from "../run/month-budget.ts";
import { waitingJobs } from "../reviewer/waiting.ts";

export interface Entry extends Question {
  /** Which question it is, whatever its evidence: the owner is told of each once. */
  key: string;
  title: string;
  blocked: string;
  evidence: { text: string; url?: string }[];
  answers: readonly AnswerKind[];
}
export interface Mailbox { entries: Entry[]; /** Projects that could not be read. */ unread: string[] }

/** The factory's mandates, who may waive each, and the waivers there are. */
export interface Rules { mandates: EnterpriseMandate[]; owners: Map<string, string>; waivers: MandateWaiver[]; /** J-211: the follow-ups decided already. */ followUps?: FollowUpDecision[] }

export interface MailboxSource {
  list(): Promise<string[]>;
  open(repository: string): { status: StatusSource };
  budgets(): Promise<BudgetApproval[]>;
  rules(): Promise<Rules>;
  chat?: ChatLedger;
  failed(e: unknown): void;
}

const dollars = (n: number) => `$${n.toFixed(2)}`;

function entry(q: Omit<Question, "id">, rests: unknown, o: Pick<Entry, "title" | "blocked" | "evidence">): Entry {
  const key = `${q.kind}:${q.project.toLowerCase()}:${q.subject}`;
  return { ...q, ...o, key, id: createHash("sha256").update(JSON.stringify([key, rests])).digest("hex").slice(0, 32), answers: ALLOWED[q.kind] };
}

export async function readMailbox(s: MailboxSource, now: Date): Promise<Mailbox> {
  const [projects, budgets, rules] = await Promise.all([s.list(), s.budgets(), s.rules()]);
  const unread: string[] = [];
  const found = await Promise.all(projects.map(async (project): Promise<Entry[]> => {
    try {
      const source = s.open(project).status;
      const store = await productRecords(source, rules.mandates);
      const out: Entry[] = [];

      const status = await mandateStatus(store, now, waiversFor(rules.waivers, project, now));
      const tests = await store.listNodes({ graph: "exploration", kind: "test" });
      for (const m of rules.mandates) {
        const is = status.get(m.id);
        if (is !== "unmet" && is !== "unserved") continue;
        const failing: { id: string; text: string; url?: string }[] = [];
        for (const c of m.criteria) {
          const runs = (await Promise.all(tests.map((t) => store.listEvidence(t.id)))).flat().filter((e) => e.checkType === "static" && e.criteria?.includes(c.id) === true);
          const last = runs.sort((a, b) => b.runAt.getTime() - a.runAt.getTime() || Number(a.passed) - Number(b.passed))[0];
          if (last?.passed === true) continue;
          failing.push({ id: c.id, text: `${c.id}: ${c.text} ${last === undefined ? "It was never checked here." : `Not met when checked on ${last.runAt.toISOString().slice(0, 10)}${last.commit === undefined ? "" : ` at ${last.commit.slice(0, 7)}`}.`}`, ...(last?.runLink === undefined ? {} : { url: last.runLink }) });
        }
        out.push(entry({ kind: "mandate", project, subject: m.id, owner: rules.owners.get(m.id) ?? "owner" }, [is, failing.map((f) => f.id)], {
          title: `${m.id} is not met: ${m.title}`, blocked: "The project's proof is red until it meets this, or you waive it until a date.",
          evidence: failing.length > 0 ? failing.map(({ text, url }) => ({ text, ...(url === undefined ? {} : { url }) })) : [{ text: "Nothing in the requirement can be checked, so nothing shows that it is met." }],
        }));
      }

      const month = now.toISOString().slice(0, 7);
      const [table, byRuns] = s.chat === undefined ? [] : await Promise.all([s.chat.spent(project, month), s.chat.byRuns(project, month)]);
      const chat = table === undefined ? 0 : Math.max(0, table - byRuns!);
      const runs = await store.listRuns();
      const m = monthBudget({ product: project, budgets, runs, ...(table === undefined ? {} : { tableUsd: table }), now });
      // J-194: the last run this month, if the budget stopped it, needs this much for its next call.
      const last = runs.filter((r) => r.startedAt.toISOString().startsWith(month)).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0];
      const needs = last?.cap === "budget" ? last.needsUsd ?? 0 : 0;
      if (m.budget === undefined || m.left <= 0 || m.left < needs) {
        out.push(entry({ kind: "budget", project, subject: month }, [m.budget ?? null, m.spent], {
          title: m.budget === undefined ? `No budget for ${month}` : `The budget for ${month} is reached`,
          blocked: m.budget === undefined ? "No paid run starts, and the chat cannot spend." : m.left <= 0 ? "No paid run starts, and the chat cannot spend." : `The last run stopped: its next call may cost up to ${dollars(needs)}, and ${dollars(m.left)} is left.`,
          evidence: [{ text: `${dollars(m.spent)} spent of ${m.budget === undefined ? "no budget" : dollars(m.budget)}${chat ? `, ${dollars(chat)} of it by the chat` : ""}.` }],
        }));
      }

      const jobs = (await store.listNodes({ graph: "prd", kind: "job" })).filter((j) => j.payload?.["history"] !== true);
      for (const w of await waitingJobs(store, jobs.map((j) => j.id), async (job) => (await source.hasTests?.(job)) === true)) {
        out.push(entry({ kind: "job", project, subject: w.job, waiting: w.id }, w.id, {
          title: `${w.job} waits for you: ${jobs.find((j) => j.id === w.job)?.title ?? ""}`,
          blocked: w.why === "used-its-attempts" ? "No agent tries it again until you send it back with what to do differently." : "It is not built until you send it back for one more round, with a reason.",
          evidence: w.evidence,
        }));
      }
      // J-211 (ADR-0052): what the records show of a fault, until the owner accepts it as work or dismisses it.
      const decided = new Set((rules.followUps ?? []).filter((d) => d.product.toLowerCase() === project.toLowerCase()).map((d) => d.followUp));
      for (const f of await followUps(store)) {
        if (decided.has(f.id)) continue;
        out.push(entry({ kind: "follow-up", project, subject: f.id }, f.triggers, {
          title: `Follow-up: ${f.title}`, blocked: "Nothing waits for it. Accept it as work to plan, or dismiss it.", evidence: f.evidence,
        }));
      }
      return out;
    } catch (e) {
      s.failed(e);
      unread.push(project);
      return [];
    }
  }));
  return { entries: found.flat(), unread: unread.sort() };
}

/** Reads the factory's mandates and waivers from its public main, with no credential. A file is read again only when it changes. */
export function githubRules(o: { fetch: (url: string, init?: any) => Promise<any>; factoryRepository: string }): () => Promise<Rules> {
  const files = factoryFiles(o);
  return async () => {
    const read = await files();
    const [requirements, adrs, waivers, decided] = await Promise.all([
      read(/^enterprise\/([^/]+)\/requirement\.json$/), read(/^adr\/(ADR-[0-9]{4})-[^/]*\.md$/), read(/^(enterprise\/waivers\.json)$/), read(/^(enterprise\/follow-ups\.json)$/),
    ]);
    const binding = adrs.filter((a) => bindsProducts(a.text));
    const owners = new Map([...requirements.map((r) => { const w = requirementOwner(r.id, r.text); return [w.id, w.owner] as const; }), ...binding.map((a) => [a.id, "owner"] as const)]);
    return {
      mandates: [...requirements.map((r) => parseRequirement(r.id, r.text)), ...binding.map((a) => parseOnProducts(a.id, a.text))].filter((m) => m.status === "in-force"),
      owners, waivers: waivers.length === 0 ? [] : parseWaivers(waivers[0]!.text, owners),
      ...(decided.length === 0 ? {} : { followUps: parseFollowUps(decided[0]!.text) }),
    };
  };
}

/** The questions the owner has been told of and that are still open. write fails, returning false, if another has written since. */
export interface Told { read(): Promise<{ keys: string[]; version: number }>; write(keys: readonly string[], version: number): Promise<boolean> }

/** Tells the owner once of each new entry (ADR-0049 point 7). One that goes away and comes back is new again. */
export async function tellOwner(o: { mailbox: Mailbox; told: Told; send(subject: string, text: string): Promise<void>; url: string; log(line: string): void }): Promise<number> {
  const { keys, version } = await o.told.read();
  const open = new Set(o.mailbox.entries.map((e) => e.key));
  // A project that could not be read has not changed, as far as anyone knows.
  const kept = keys.filter((k) => open.has(k) || o.mailbox.unread.some((p) => k.split(":")[1] === p.toLowerCase()));
  const fresh = o.mailbox.entries.filter((e) => !keys.includes(e.key));
  if (fresh.length === 0 && kept.length === keys.length) return 0;
  // Written before anything is sent, so two at once cannot both send.
  if (!(await o.told.write([...kept, ...fresh.map((e) => e.key)], version))) return 0;
  const unsent: string[] = [];
  for (const e of fresh) {
    try {
      // SNS takes a subject of ASCII letters, under 100 of them. The rest is on the console's own page, behind the sign-in.
      await o.send(`Factory: ${e.project} waits for you (${e.subject})`.replace(/[^\x20-\x7e]/g, "?").slice(0, 99),
        `${e.project}\n${e.kind === "mandate" ? `A requirement is not met: ${e.subject}` : e.kind === "budget" ? `The budget for ${e.subject} needs your decision` : e.kind === "follow-up" ? "A fault was found that may need follow-up work" : `${e.subject} waits for your decision`}\n\nSee the evidence and answer it in the console:\n${o.url}?view=manager\n`);
    } catch (error) {
      unsent.push(e.key);
      o.log(JSON.stringify({ fn: "front", outcome: "error", reason: "tell_failed", error: error instanceof Error ? error.name : "unknown" }));
    }
  }
  // One that was not sent is new again next time.
  if (unsent.length > 0) await o.told.write([...kept, ...fresh.map((e) => e.key).filter((k) => !unsent.includes(k))], version + 1);
  o.log(JSON.stringify({ fn: "front", event: "told", sent: fresh.length - unsent.length, open: o.mailbox.entries.length }));
  return fresh.length - unsent.length;
}
