// J-179 (ADR-0049 points 1, 2 and 7): everything that waits for the owner, in every project, computed by code from the
// records and the repositories. A project that cannot be read is named and does not hide the others. Tests: tests/J-179.
import { createHash } from "node:crypto";
import { productRecords, type StatusSource } from "./status.ts";
import { ALLOWED, parseFollowUps, type AnswerKind, type FollowUpDecision, type Question } from "./answer.ts";
import { byFault, followUps } from "../store/follow-ups.ts";
import type { ChatLedger } from "./chat-budget.ts";
import { bindsProducts, parseOnProducts, parseRequirement, requirementOwner, type EnterpriseMandate } from "../enterprise/mandate-text.ts";
import { parseWaivers, waiversFor, type MandateWaiver } from "../enterprise/waiver-text.ts";
import { forOutcomeOwner } from "./now.ts";
import { factoryFiles } from "./factory-files.ts";
import { touches } from "../outcomes/map.ts";
import { outcomeRepository } from "../outcomes/repository.ts";
import { mandateStatus } from "../proof/tree.ts";
import { monthBudget, type BudgetApproval } from "../run/month-budget.ts";
import { lastDecision, parseRunsDecisions, type RunsDecision } from "../run/runs-control.ts";
import { openReplacements } from "../planning/replacements.ts";
import { mainBlocked } from "../coordinator/blocked.ts";
import { ROLES, stalledSteps } from "../coordinator/stalled.ts";
import { blockedCause, costOfGoingOn, stalledCause } from "../operator/stuck.ts";
import { operatorReports } from "../store/operator-reports.ts";
import { runRole } from "../store/run-id.ts";
import { openFindings, waitingJobs, type Finding } from "../reviewer/waiting.ts";

export interface Entry extends Question {
  /** Which question it is, whatever its evidence: the owner is told of each once. */
  key: string;
  title: string;
  blocked: string;
  evidence: { text: string; url?: string; /** A model wrote it (J-229). */ by?: "ai" }[];
  answers: readonly AnswerKind[];
}
type Evidence = Entry["evidence"];
/** J-196: one project's findings, for the owner to answer in one go. */
export interface Together { project: string; findings: (Finding & { title: string; /** J-242: what the operator found of its job. */ cause?: Evidence })[] }
export interface Mailbox { entries: Entry[]; /** Only when there are any. */ together?: Together[]; /** Projects that could not be read. */ unread: string[]; /** J-193: each project's automatic runs, for the owner to stop or start. Nothing waits for these. */ controls?: Entry[] }

/** The factory's mandates, who may waive each, and the waivers there are. */
export interface Rules { mandates: EnterpriseMandate[]; owners: Map<string, string>; waivers: MandateWaiver[]; /** J-211: the follow-ups decided already. */ followUps?: FollowUpDecision[]; /** J-193: whose automatic runs the owner stopped. */ runs?: RunsDecision[]; /** J-239: the approved outcomes that have a map, oldest first. */ outcomes?: { file: string; text: string }[] }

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
  const together: Together[] = [];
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
      // The operator has a budget of its own (J-242).
      const last = runs.filter((r) => runRole(r.runId) !== "operator" && r.startedAt.toISOString().startsWith(month)).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0];
      const needs = last?.cap === "budget" ? last.needsUsd ?? 0 : 0;
      if (m.budget === undefined || m.left <= 0 || m.left < needs) {
        out.push(entry({ kind: "budget", project, subject: month }, [m.budget ?? null, m.spent], {
          title: m.budget === undefined ? `No budget for ${month}` : `The budget for ${month} is reached`,
          blocked: m.budget === undefined ? "No paid run starts, and the chat cannot spend." : m.left <= 0 ? "No paid run starts, and the chat cannot spend." : `The last run stopped: its next call may cost up to ${dollars(needs)}, and ${dollars(m.left)} is left.`,
          evidence: [{ text: `${dollars(m.spent)} spent of ${m.budget === undefined ? "no budget" : dollars(m.budget)}${chat ? `, ${dollars(chat)} of it by the chat` : ""}.` }],
        }));
      }

      // J-239 (ADR-0058 point 5): a conflict is shown with everything it meets, from the project's latest map.
      const map = (rules.outcomes ?? []).filter((x) => outcomeRepository(x.text)?.toLowerCase() === project.toLowerCase() && /^## Map\s*$/im.test(x.text)).at(-1)?.text;
      const met = (evidence: Entry["evidence"]): Entry["evidence"] => (map === undefined ? evidence : [...evidence, ...touches(map, evidence.map((e) => e.text).join("\n")).map((l) => ({ text: `From the map: ${l}` }))]);
      const jobs = (await store.listNodes({ graph: "prd", kind: "job" })).filter((j) => j.payload?.["history"] !== true);
      const ids = jobs.map((j) => j.id), tested = async (job: string) => (await source.hasTests?.(job)) === true;
      const findings: Together["findings"] = (await openFindings(store, ids, tested)).map((f) => ({ ...f, title: jobs.find((j) => j.id === f.job)?.title ?? "" }));
      // J-242 (ADR-0056 point 3): what the operator found is told in the question that is open already, so there is one. Its new key
      // has the owner told once more, now that the question says why. What it writes answers nothing.
      const reports = await operatorReports(store);
      const told = (e: Entry, cause: string, roles: readonly string[]): Entry => {
        const r = reports.find((x) => x.cause === cause);
        if (r === undefined) return e;
        if (r.found === undefined) return { ...e, evidence: [{ text: `The operator could not tell why. It would have to see: ${r.missing}`, by: "ai" }, ...e.evidence] };
        const usd = costOfGoingOn(runs, roles), { why, proposal, touches } = r.found;
        return {
          ...e, key: `${e.key}:${cause}`, blocked: `${e.blocked} ${usd === undefined ? "What going on costs is not known: no such run is recorded." : `Going on costs about ${dollars(usd)}, by what the last runs cost.`}`,
          evidence: [{ text: `Why: ${why}`, by: "ai" }, { text: `Proposed: ${proposal}`, by: "ai" }, ...(touches.length === 0 ? [] : [{ text: `It also touches: ${touches.join("; ")}`, by: "ai" as const }]), { text: `The operator read ${r.read.length === 0 ? "only what is below" : r.read.join("; ")}.` }, ...e.evidence],
        };
      };
      const waits = await waitingJobs(store, ids, tested);
      for (const w of waits) {
        const found = reports.find((r) => r.cause === w.id)?.found;
        for (const f of findings.filter((x) => found !== undefined && x.job === w.job)) {
          f.cause = [{ text: `Why: ${found!.why}`, by: "ai" }, { text: `Proposed: ${found!.proposal}`, by: "ai" }];
          if (f.kind === "attempts") f.suggested = found!.words;
        }
        out.push(told(entry({ kind: "job", project, subject: w.job, waiting: w.id }, w.id, {
          title: `${w.job} waits for you: ${jobs.find((j) => j.id === w.job)?.title ?? ""}`,
          blocked: w.why === "test-in-question" ? "The operator says its test is wrong. No agent tries it again until you send it back with what to do." : w.why === "used-its-attempts" ? "No agent tries it again until you send it back with what to do differently." : "It is not built until you send it back for one more round, with a reason.",
          evidence: met(w.evidence),
        }), w.id, w.why === "open-challenges" ? [...ROLES.revise, ...ROLES.review] : ROLES.build));
      }
      // J-211 (ADR-0052): what the records show of a fault, until the owner accepts it as work or dismisses it.
      // J-228: one entry for one fault. An answer to one of its follow-ups settles those known on that day; a later one is new.
      const decided = (rules.followUps ?? []).filter((d) => d.product.toLowerCase() === project.toLowerCase());
      for (const fault of byFault(await followUps(store))) {
        const answers = decided.filter((d) => fault.some((f) => f.id === d.followUp));
        const [f, ...more] = fault.filter((x) => !answers.some((d) => d.followUp === x.id || x.at.slice(0, 10) <= d.on));
        if (f === undefined) continue;
        out.push(entry({ kind: "follow-up", project, subject: f.id }, [f, ...more].map((x) => x.triggers), {
          title: `Follow-up: ${f.title}${more.length === 0 ? "" : `, and ${more.length} more like it`}`,
          blocked: `Nothing waits for it. Accept it as work to plan, or dismiss it.${more.length === 0 ? "" : " One answer is for all of them."}`,
          evidence: [...f.evidence, ...more.flatMap((x) => x.evidence.map((e, i) => (i === 0 ? { ...e, text: `${x.title}: ${e.text}` } : e)))],
        }));
      }
      // J-232 (ADR-0042): a new rule that would take the place of earlier ones. What the product does is the outcome owner's to say.
      for (const r of await openReplacements(store)) {
        out.push(entry({ kind: "replacement", project, subject: r.by, waiting: r.id }, r.id, {
          title: "A new rule would replace an old one", blocked: `${r.by.split("#")[0]} is not built until you say yes. To keep the old rule instead, say so where you ask for something.`,
          evidence: met([{ text: `New rule: ${r.text}`, by: "ai" }, ...r.replaces.map((o) => ({ text: `Old rule, ${o.id}: ${o.text}`, by: "ai" as const }))]),
        }));
      }
      // J-193 (ADR-0053): a step that was paid for again and again and recorded nothing is not started again by the factory.
      for (const s of await stalledSteps(store)) {
        out.push(told(entry({ kind: "stalled", project, subject: s.step }, s.runs, {
          title: `The factory stopped: ${s.step} ran ${s.runs.length} times and recorded nothing`,
          blocked: "It starts this step no more by itself. Once what is wrong is mended, start the step by hand in GitHub: the factory goes on after it.",
          evidence: s.runs.map((r) => ({ text: "A run that recorded nothing.", url: r.split("#")[0]! })),
        }), stalledCause(s), ROLES[s.step]));
      }
      // J-242: what stops every job at once was said only in the run's summary.
      const blocked = await mainBlocked({ store, tested, now });
      if (blocked !== undefined && !waits.some((w) => w.job === blocked.job)) {
        out.push(told(entry({ kind: "stalled", project, subject: "main" }, blocked, {
          title: "Nothing more can be built", blocked: "The factory builds nothing for it until this is mended.", evidence: [{ text: `${blocked.why[0]!.toUpperCase()}${blocked.why.slice(1)}.` }],
        }), blockedCause(blocked), ROLES.build));
      }
      if (findings.length > 0) together.push({ project, findings });
      return out;
    } catch (e) {
      s.failed(e);
      unread.push(project);
      return [];
    }
  }));
  const controls = rules.runs === undefined ? undefined : projects.map((project) => {
    const d = lastDecision(rules.runs!, project), stopped = d?.runs === "stop", of = rules.runs!.filter((r) => r.product.toLowerCase() === project.toLowerCase()).length;
    return { ...entry({ kind: "runs", project, subject: "runs" }, of, {
      title: stopped ? "stopped" : "running", blocked: stopped ? "The factory starts nothing for it until you start it again." : "The factory plans and builds what you approved, until its budget is used or something waits for you. A step that has begun is finished.",
      evidence: d === undefined ? [] : [{ text: `${d.on}: ${d.reason}` }],
    }), answers: [stopped ? "start" : "stop"] as const };
  });
  together.sort((a, b) => projects.indexOf(a.project) - projects.indexOf(b.project));
  return { entries: found.flat(), unread: unread.sort(), ...(together.length === 0 ? {} : { together }), ...(controls === undefined ? {} : { controls }) };
}

/** Reads the factory's mandates and waivers from its public main, with no credential. A file is read again only when it changes. */
export function githubRules(o: { fetch: (url: string, init?: any) => Promise<any>; factoryRepository: string }): () => Promise<Rules> {
  const files = factoryFiles(o);
  return async () => {
    const read = await files();
    const [requirements, adrs, waivers, decided, runs, outcomes] = await Promise.all([
      read(/^enterprise\/([^/]+)\/requirement\.json$/), read(/^adr\/(ADR-[0-9]{4})-[^/]*\.md$/), read(/^(enterprise\/waivers\.json)$/), read(/^(enterprise\/follow-ups\.json)$/), read(/^(enterprise\/runs\.json)$/), read(/^(outcomes\/[^/]+\.md)$/),
    ]);
    const binding = adrs.filter((a) => bindsProducts(a.text));
    const owners = new Map([...requirements.map((r) => { const w = requirementOwner(r.id, r.text); return [w.id, w.owner] as const; }), ...binding.map((a) => [a.id, "owner"] as const)]);
    return {
      mandates: [...requirements.map((r) => parseRequirement(r.id, r.text)), ...binding.map((a) => parseOnProducts(a.id, a.text))].filter((m) => m.status === "in-force"),
      owners, waivers: waivers.length === 0 ? [] : parseWaivers(waivers[0]!.text, owners),
      ...(decided.length === 0 ? {} : { followUps: parseFollowUps(decided[0]!.text) }),
      runs: runs.length === 0 ? [] : parseRunsDecisions(runs[0]!.text),
      ...(outcomes.some((x) => /^## Map\s*$/im.test(x.text)) ? { outcomes: outcomes.filter((x) => /^## Map\s*$/im.test(x.text)).map((x) => ({ file: x.id, text: x.text })).sort((a, b) => a.file.localeCompare(b.file, "en", { numeric: true })) } : {}),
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
        `${e.project}\n${e.kind === "mandate" ? `A requirement is not met: ${e.subject}` : e.kind === "budget" ? `The budget for ${e.subject} needs your decision` : e.kind === "follow-up" ? "A fault was found that may need follow-up work" : e.kind === "stalled" ? e.subject === "main" ? "The factory stopped, because nothing more can be built" : "The factory stopped, because a step did nothing each time" : e.kind === "replacement" ? "A new rule would replace an old one, and waits for your yes" : `${e.subject} waits for your decision`}${/:[0-9a-f]{32}$/.test(e.key) ? "\nThe operator found why, and says what would mend it." : ""}\n\nSee the evidence and answer it in the console:\n${o.url}?view=${forOutcomeOwner(e) ? `owner&project=${encodeURIComponent(e.project)}` : "manager"}\n`);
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
