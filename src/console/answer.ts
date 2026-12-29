// J-179 (ADR-0049 points 3 to 5): an answer changes one thing, as one entry in one of the owner's files; the answers to one
// project's findings may be confirmed together, as one entry (J-196). front shows the
// entry, pusher makes it again and compares, and the gate checks that nothing else changed. Tests: tests/J-179.
import { sha256Hex } from "./diff.ts";
import { BUDGETS_PATH } from "./project.ts";
import { parseBudgets, type BudgetApproval } from "../run/month-budget.ts";
import { parseRunsDecisions, lastDecision, RUNS_PATH, type RunsDecision } from "../run/runs-control.ts";
import { isDay, parseWaivers, type MandateWaiver } from "../enterprise/waiver-text.ts";
import { MAX_ANSWER, type FindingAnswer } from "../reviewer/waiting.ts";

export const WAIVERS_PATH = "enterprise/waivers.json";
export const SEND_BACKS_PATH = "enterprise/send-backs.json";
/** J-211 (ADR-0052 point 3): which follow-ups the owner accepted as work, or dismissed. */
export const FOLLOW_UPS_PATH = "enterprise/follow-ups.json";
/** J-196: the owner's answers to the findings of one project's jobs, confirmed together. */
export const ANSWERS_PATH = "enterprise/answers.json";
/** J-232: the owner's yes to a new rule of a project that takes the place of earlier ones. */
export const REPLACEMENTS_PATH = "enterprise/replacements.json";
/** The file each answer's branch may change: answer/<name>-<hash>. */
export const ANSWER_FILES: Readonly<Record<string, string>> = Object.freeze({ budgets: BUDGETS_PATH, waivers: WAIVERS_PATH, "send-backs": SEND_BACKS_PATH, "follow-ups": FOLLOW_UPS_PATH, runs: RUNS_PATH, answers: ANSWERS_PATH, replacements: REPLACEMENTS_PATH });
export const ANSWER_BRANCH = /^answer\/(budgets|waivers|send-backs|follow-ups|runs|answers|replacements)-[0-9a-f]{32}$/;

export const ANSWER_REFUSALS = {
  badRequest: "bad_request", notAllowed: "answer_not_allowed", badAmount: "bad_amount", badReason: "bad_reason", badDay: "bad_day",
  entryChanged: "entry_changed", changedAfterApproval: "changed_after_approval", alreadyAnswered: "already_answered", anotherWaits: "another_change_waits",
} as const;
export type AnswerRefusal = (typeof ANSWER_REFUSALS)[keyof typeof ANSWER_REFUSALS];
const R = ANSWER_REFUSALS;

export type EntryKind = "mandate" | "budget" | "job" | "follow-up" | "runs" | "stalled" | "replacement";
export type AnswerKind = "waive" | "month" | "extra" | "send-back" | "accept" | "dismiss" | "stop" | "start" | "replace";
export const ALLOWED: Readonly<Record<EntryKind, readonly AnswerKind[]>> = Object.freeze({ mandate: ["waive"], budget: ["month", "extra"], job: ["send-back"], "follow-up": ["accept", "dismiss"], runs: ["stop", "start"], stalled: [], replacement: ["replace"] });

/** What an answer is about: an entry of the list. subject: the mandate, the month, the job or the follow-up. */
export interface Question { id: string; kind: EntryKind; project: string; subject: string; /** Who may waive the mandate. */ owner?: string; /** The job's state it answers (src/reviewer/waiting.ts), or the words of both rules (src/planning/replacements.ts). */ waiting?: string; /** What the follow-up is, in words. */ title?: string }
/** The question an entry of the list asks: the entry without what is only shown, but for a follow-up's words, which its answer keeps. */
export function questionOf(e: Question): Question {
  const { id, kind, project, subject, owner, waiting, title } = e;
  return { id, kind, project, subject, ...(owner === undefined ? {} : { owner }), ...(waiting === undefined ? {} : { waiting }), ...(kind === "follow-up" && title !== undefined ? { title } : {}) };
}
export interface Answer { answer: unknown; usd?: unknown; reason?: unknown; expires?: unknown }
/** The owner's decision to send a job back. The gate applies it only while the job still waits as it did. */
export interface SendBack { product: string; job: string; waiting: string; approvedBy: string; reason: string; on: string }
/** The owner's decision on one follow-up (src/store/follow-ups.ts). An accepted one is work to plan. */
export interface FollowUpDecision { product: string; followUp: string; title: string; decision: "accept" | "dismiss"; approvedBy: string; reason: string; on: string }
/** J-232: the owner's yes to one new rule. The gate applies it only while both rules read as they did. */
export interface ReplacementYes { product: string; by: string; waiting: string; approvedBy: string; on: string }
/** J-196: what the owner said of the findings of one project's jobs, in one confirmation. */
export interface TogetherAnswers { product: string; answers: FindingAnswer[]; approvedBy: string; on: string }
export interface AnswerChange { ok: true; file: string; path: string; entry: BudgetApproval | MandateWaiver | SendBack | FollowUpDecision | RunsDecision | TogetherAnswers | ReplacementYes; text: string; sha256: string }

const REASON = "Set in the console when the month's budget was reached.";
const PRODUCT = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const HEX32 = /^[0-9a-f]{32}$/;
const CRITERION = /^J-[0-9]{1,6}#[0-9]{1,3}$/;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const plain = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= 1000 && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(v);

/** The one entry an answer makes, as text and as the hash the owner approves. Depends only on the question, the answer and the day. */
export function answerChange(q: Question, a: Answer, now: Date): AnswerChange | { ok: false; reason: AnswerRefusal } {
  const refuse = (reason: AnswerRefusal) => ({ ok: false as const, reason });
  if (typeof q?.id !== "string" || typeof q.project !== "string" || !PRODUCT.test(q.project) || typeof q.subject !== "string" || !Object.hasOwn(ALLOWED, q.kind)) return refuse(R.badRequest);
  if (!ALLOWED[q.kind].includes(a?.answer as AnswerKind)) return refuse(R.notAllowed);
  const on = now.toISOString().slice(0, 10), month = on.slice(0, 7);
  const made = (file: string, entry: AnswerChange["entry"]): AnswerChange => {
    const text = JSON.stringify(entry, null, 2);
    return { ok: true, file, path: ANSWER_FILES[file]!, entry, text, sha256: sha256Hex(`${q.id}\n${ANSWER_FILES[file]}\n${text}`) };
  };
  if (q.kind === "budget") {
    const { usd } = a;
    if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0 || Number(usd.toFixed(2)) !== usd) return refuse(R.badAmount);
    if (q.subject !== month) return refuse(R.entryChanged);
    const approval = { approvedBy: "owner", reason: REASON, on };
    return made("budgets", a.answer === "month" ? { product: q.project, monthlyUsd: usd, from: month, ...approval } : { product: q.project, extraUsd: usd, month, ...approval });
  }
  if (q.kind === "replacement") {
    if (typeof q.waiting !== "string" || !HEX32.test(q.waiting) || !CRITERION.test(q.subject)) return refuse(R.badRequest);
    return made("replacements", { product: q.project, by: q.subject, waiting: q.waiting, approvedBy: "owner", on });
  }
  if (!plain(a.reason)) return refuse(R.badReason);
  const reason = a.reason.trim();
  if (q.kind === "mandate") {
    if (typeof q.owner !== "string" || q.owner === "") return refuse(R.badRequest);
    // A waiver ends when its day starts, so today is over already.
    if (typeof a.expires !== "string" || !isDay(a.expires) || a.expires <= on) return refuse(R.badDay);
    return made("waivers", { mandate: q.subject, product: q.project, approvedBy: q.owner, reason, expires: a.expires });
  }
  if (q.kind === "follow-up") {
    if (!HEX32.test(q.subject) || !plain(q.title)) return refuse(R.badRequest);
    return made("follow-ups", { product: q.project, followUp: q.subject, title: q.title, decision: a.answer as FollowUpDecision["decision"], approvedBy: "owner", reason, on });
  }
  if (q.kind === "runs") return made("runs", { product: q.project, runs: a.answer as RunsDecision["runs"], approvedBy: "owner", reason, on });
  if (typeof q.waiting !== "string" || !/^[0-9a-f]{32}$/.test(q.waiting) || !/^J-[0-9]{1,6}$/.test(q.subject)) return refuse(R.badRequest);
  return made("send-backs", { product: q.project, job: q.subject, waiting: q.waiting, approvedBy: "owner", reason, on });
}

const JOB = /^J-[0-9]{1,6}$/;
/** More findings than this at once is not a person reading them. */
const MAX_TOGETHER = 100;
/** The answers with nothing else in them, or undefined if one is not whole or two are to the same finding. */
function wholeAnswers(list: unknown): FindingAnswer[] | undefined {
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_TOGETHER) return undefined;
  const out: FindingAnswer[] = [];
  for (const v of list as Record<string, unknown>[]) {
    const { job, finding, answer, reason } = v ?? {};
    if (typeof job !== "string" || !JOB.test(job) || typeof finding !== "string" || !HEX32.test(finding) || out.some((x) => x.finding === finding)) return undefined;
    if ((answer !== "answer" && answer !== "dismiss") || !plain(reason) || reason.length > MAX_ANSWER) return undefined;
    out.push({ job, finding, answer, reason: reason.trim() });
  }
  return out;
}

/** J-196: the one entry that holds the owner's answers to one project's findings, and the hash the owner approves. */
export function togetherChange(project: unknown, answers: unknown, now: Date): AnswerChange | { ok: false; reason: AnswerRefusal } {
  if (typeof project !== "string" || !PRODUCT.test(project)) return { ok: false, reason: R.badRequest };
  const whole = wholeAnswers(answers);
  if (whole === undefined) return { ok: false, reason: Array.isArray(answers) && answers.some((a) => !plain(a?.reason)) ? R.badReason : R.badRequest };
  const entry: TogetherAnswers = { product: project, answers: whole, approvedBy: "owner", on: now.toISOString().slice(0, 10) };
  const text = JSON.stringify(entry, null, 2);
  return { ok: true, file: "answers", path: ANSWERS_PATH, entry, text, sha256: sha256Hex(`${ANSWERS_PATH}\n${text}`) };
}

export function parseTogether(text: string): TogetherAnswers[] {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error("the answers file is not a list");
  return list.map((v) => {
    const t = (v ?? {}) as Record<string, unknown>;
    const whole = wholeAnswers(t["answers"]);
    // As togetherChange writes it: a field more, or one trimmed or ordered otherwise, is not.
    if (Object.keys(t).join() !== "product,answers,approvedBy,on" || !PRODUCT.test(String(t["product"])) || whole === undefined || JSON.stringify(whole) !== JSON.stringify(t["answers"]) ||
      t["approvedBy"] !== "owner" || !isDay(String(t["on"]))) throw new Error(`the answers for ${String(t["product"])} are not whole`);
    return t as unknown as TogetherAnswers;
  });
}

export function parseReplacements(text: string): ReplacementYes[] {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error("the replacements file is not a list");
  return list.map((v) => {
    const r = (v ?? {}) as Record<string, unknown>;
    if (Object.keys(r).join() !== "product,by,waiting,approvedBy,on" || !PRODUCT.test(String(r["product"])) || !CRITERION.test(String(r["by"])) || !HEX32.test(String(r["waiting"])) ||
      r["approvedBy"] !== "owner" || !isDay(String(r["on"]))) throw new Error(`the yes to ${String(r["by"])} in ${String(r["product"])} is not whole`);
    return r as unknown as ReplacementYes;
  });
}

export function parseSendBacks(text: string): SendBack[] {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error("the send-backs file is not a list");
  const fields = ["product", "job", "waiting", "approvedBy", "reason", "on"];
  return list.map((v) => {
    const s = (v ?? {}) as Record<string, unknown>;
    if (Object.keys(s).join() !== fields.join() || !PRODUCT.test(String(s["product"])) || !/^J-[0-9]{1,6}$/.test(String(s["job"])) || !/^[0-9a-f]{32}$/.test(String(s["waiting"])) ||
      s["approvedBy"] !== "owner" || !plain(s["reason"]) || !isDay(String(s["on"]))) throw new Error(`the send-back of ${String(s["job"])} in ${String(s["product"])} is not whole`);
    return s as unknown as SendBack;
  });
}

export function parseFollowUps(text: string): FollowUpDecision[] {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error("the follow-ups file is not a list");
  const fields = ["product", "followUp", "title", "decision", "approvedBy", "reason", "on"];
  return list.map((v) => {
    const f = (v ?? {}) as Record<string, unknown>;
    if (Object.keys(f).join() !== fields.join() || !PRODUCT.test(String(f["product"])) || !HEX32.test(String(f["followUp"])) || !plain(f["title"]) ||
      (f["decision"] !== "accept" && f["decision"] !== "dismiss") || f["approvedBy"] !== "owner" || !plain(f["reason"]) || !isDay(String(f["on"]))) throw new Error(`the decision on follow-up ${String(f["followUp"])} in ${String(f["product"])} is not whole`);
    return f as unknown as FollowUpDecision;
  });
}

const asText = (list: readonly unknown[]) => JSON.stringify(list, null, 2) + "\n";
/** Every mandate the file names, with the owner it says: for reading a waivers file whose mandates are checked elsewhere. */
const ownersIn = (text: string) => new Map((JSON.parse(text) as { mandate?: unknown; approvedBy?: unknown }[]).map((w) => [String(w?.mandate), String(w?.approvedBy)]));

/** The file with the answer's entry at its end; undefined when it is there already. A new waiver takes an expired one's place. */
export function withAnswer(before: string | undefined, c: { file: string; entry: AnswerChange["entry"] }, now: Date): string | undefined {
  if (c.file === "budgets") {
    const list = before === undefined ? [] : parseBudgets(before);
    return asText([...list, c.entry]);
  }
  if (c.file === "waivers") {
    const w = c.entry as MandateWaiver;
    const list = before === undefined ? [] : parseWaivers(before, ownersIn(before));
    const old = list.find((x) => x.mandate === w.mandate && same(x.product, w.product));
    if (old !== undefined && now.getTime() < Date.parse(old.expires)) return undefined;
    return asText([...list.filter((x) => x !== old), w]);
  }
  if (c.file === "follow-ups") {
    const list = before === undefined ? [] : parseFollowUps(before);
    const f = c.entry as FollowUpDecision;
    return list.some((x) => same(x.product, f.product) && x.followUp === f.followUp) ? undefined : asText([...list, f]);
  }
  if (c.file === "answers") {
    const list = before === undefined ? [] : parseTogether(before);
    const t = c.entry as TogetherAnswers;
    // A finding may be answered again while no answer to it was applied; its ID changes when one is.
    return list.some((x) => JSON.stringify(x) === JSON.stringify(t)) ? undefined : asText([...list, t]);
  }
  if (c.file === "replacements") {
    const list = before === undefined ? [] : parseReplacements(before);
    const r = c.entry as ReplacementYes;
    return list.some((x) => same(x.product, r.product) && x.waiting === r.waiting) ? undefined : asText([...list, r]);
  }
  if (c.file === "runs") {
    const list = before === undefined ? [] : parseRunsDecisions(before);
    const d = c.entry as RunsDecision;
    return (lastDecision(list, d.product)?.runs ?? "start") === d.runs ? undefined : asText([...list, d]);
  }
  const list = before === undefined ? [] : parseSendBacks(before);
  const s = c.entry as SendBack;
  return list.some((x) => same(x.product, s.product) && x.waiting === s.waiting) ? undefined : asText([...list, s]);
}

/** Whether `after` is `before` with exactly one answer in it, as answerChange makes it. owners: who may waive each mandate. */
export function isOneAnswer(file: string, before: string | undefined, after: string, o: { factoryRepository: string; owners: ReadonlyMap<string, string>; now: Date }): boolean {
  try {
    const entry = (JSON.parse(after) as Record<string, any>[]).at(-1);
    if (entry === undefined || same(String(entry["product"]), o.factoryRepository)) return false;
    const q = { id: "", project: String(entry["product"]) };
    // The day it was made; a waiver does not say, and must still have time to run.
    const day = file === "waivers" ? o.now : new Date(`${entry["on"]}T00:00:00Z`);
    const made = file === "answers" ? togetherChange(entry["product"], entry["answers"], day)
      : file === "budgets"
        ? answerChange({ ...q, kind: "budget", subject: String(entry["on"]).slice(0, 7) }, "monthlyUsd" in entry ? { answer: "month", usd: entry["monthlyUsd"] } : { answer: "extra", usd: entry["extraUsd"] }, day)
      : file === "waivers"
        ? answerChange({ ...q, kind: "mandate", subject: String(entry["mandate"]), owner: o.owners.get(String(entry["mandate"])) ?? "" }, { answer: "waive", reason: entry["reason"], expires: entry["expires"] }, day)
      : file === "follow-ups"
        ? answerChange({ ...q, kind: "follow-up", subject: String(entry["followUp"]), title: entry["title"] }, { answer: entry["decision"], reason: entry["reason"] }, day)
      : file === "replacements"
        ? answerChange({ ...q, kind: "replacement", subject: String(entry["by"]), waiting: entry["waiting"] }, { answer: "replace" }, day)
      : file === "runs"
        ? answerChange({ ...q, kind: "runs", subject: "runs" }, { answer: entry["runs"], reason: entry["reason"] }, day)
        : answerChange({ ...q, kind: "job", subject: String(entry["job"]), waiting: entry["waiting"] }, { answer: "send-back", reason: entry["reason"] }, day);
    return made.ok && made.file === file && withAnswer(before, made, o.now) === after;
  } catch {
    return false;
  }
}
