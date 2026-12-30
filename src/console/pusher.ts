// J-703 (part A): pusher, the console's pull-request function (PRD-007, ADR-0014, ADR-0021 points 4 and 5, ADR-0022).
// It runs no model. It takes the owner's session, a draft ID and the hash of what the owner was shown, checks the
// draft in code, and opens a pull request that adds exactly that file under outcomes/. It never writes to main and
// never merges. Every action is one log line with its draft and result. Tests: tests/J-703/pusher.test.ts.
import { guard } from "./session.ts";
import { parseOutcome } from "../outcomes/parse.ts";
import { mapProblem } from "../outcomes/map.ts";
import { promisesProblem } from "../outcomes/promises.ts";
import { BUDGETS_PATH, projectChange, PROJECT_REFUSALS, withProject, type ProjectRequest } from "./project.ts";
import { ANSWER_REFUSALS, answerChange, togetherChange, withAnswer, type Answer, type AnswerChange, type Question } from "./answer.ts";
import type { BudgetApproval } from "../run/month-budget.ts";
import { nextVersion } from "./version.ts";
import { newFileDiff as diffOf, sha256Hex as hashOf } from "./diff.ts";

/** The hash and the diff the owner is shown (src/console/diff.ts), as pusher checks them. */
export const sha256Hex = hashOf;
export const newFileDiff = diffOf;

export const MAX_OUTCOME_BYTES = 16 * 1024;

/** pusher's reason codes (ADR-0015). */
export const REFUSALS = {
  badRequest: "bad_request",
  noDraft: "no_draft",
  changedAfterApproval: "changed_after_approval",
  pathNotAllowed: "path_not_allowed",
  badName: "bad_name",
  tooLarge: "too_large",
  notAnOutcome: "not_an_outcome",
  noRepository: "no_repository",
  notMapped: "not_mapped",
  notPromised: "not_promised",
  alreadyExists: "already_exists",
  nameTaken: "name_taken",
  alreadyOpen: "already_open",
} as const;
export type Refusal = (typeof REFUSALS)[keyof typeof REFUSALS];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const OUTCOME_PATH = /^outcomes\/[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const REPOSITORY_LINE = /^Repository:\s*([A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100})\s*$/m;


interface DraftLike { id: string; path?: string; content?: string }

/** The checks pusher applies in code before anything reaches GitHub. */
export function checkDraft(draft: DraftLike | undefined, approvedSha: string, factoryRepository: string):
  { ok: true; path: string; content: string; title: string; repository: string } | { ok: false; reason: Refusal } {
  if (draft === undefined || typeof draft.path !== "string" || typeof draft.content !== "string") return { ok: false, reason: REFUSALS.noDraft };
  const { path, content } = draft;
  if (sha256Hex(content) !== approvedSha) return { ok: false, reason: REFUSALS.changedAfterApproval };
  if (!path.startsWith("outcomes/") || path.includes("..")) return { ok: false, reason: REFUSALS.pathNotAllowed };
  if (!OUTCOME_PATH.test(path)) return { ok: false, reason: REFUSALS.badName };
  if (Buffer.byteLength(content, "utf8") > MAX_OUTCOME_BYTES) return { ok: false, reason: REFUSALS.tooLarge };
  let title: string;
  try {
    title = parseOutcome(path, "", content).title;
  } catch {
    return { ok: false, reason: REFUSALS.notAnOutcome };
  }
  const repository = REPOSITORY_LINE.exec(content)?.[1];
  if (repository === undefined || repository.toLowerCase() === factoryRepository.toLowerCase()) return { ok: false, reason: REFUSALS.noRepository };
  return { ok: true, path, content, title, repository };
}

/** The GitHub calls pusher makes; github-write.ts implements them through the console's GitHub App. */
export interface GitHubWrite {
  mainSha(): Promise<string>;
  fileExists(path: string): Promise<boolean>;
  createBranch(branch: string, sha: string): Promise<void>;
  putFile(branch: string, path: string, content: string, message: string): Promise<void>;
  openPr(head: string, title: string, body: string): Promise<string>;
}
/** What starting a project needs besides (J-180): the budgets file as main has it, and writing over exactly that version. */
export interface GitHubProjectWrite extends GitHubWrite {
  readMain(path: string): Promise<{ text: string; sha: string } | undefined>;
  putFile(branch: string, path: string, content: string, message: string, replaces?: string): Promise<void>;
  /** The answer/ and project/ branches that main does not have yet (J-179). */
  openBranches?(): Promise<string[]>;
}

/** J-179: two open changes to one of the owner's files cannot both merge, so the second waits for the first. */
async function anotherWaits(github: GitHubProjectWrite, file: string): Promise<boolean> {
  const open = (await github.openBranches?.()) ?? [];
  return open.some((b) => b.startsWith(`answer/${file}-`) || (file === "budgets" && b.startsWith("project/")));
}

/** Opens one pull request adding exactly the approved file, on the draft's own branch. */
export async function openOutcomePr(o: { draftId: string; sha256: string; path: string; content: string; title: string; github: GitHubWrite; /** J-192: a later version's branch, since the draft's own is used once. */ branch?: string }):
  Promise<{ ok: true; pr: string } | { ok: false; reason: Refusal }> {
  if (await o.github.fileExists(o.path)) return { ok: false, reason: REFUSALS.alreadyExists };
  const branch = o.branch ?? `outcome/${o.draftId}`;
  const base = await o.github.mainSha();
  try {
    await o.github.createBranch(branch, base);
  } catch (e) {
    if ((e as { name?: unknown } | null)?.name === "BranchExists") return { ok: false, reason: REFUSALS.alreadyOpen };
    throw e;
  }
  await o.github.putFile(branch, o.path, o.content, `Outcome: ${o.title}`);
  const body = [
    `The owner approved this outcome in the console (ADR-0014). pusher opened this pull request; the gate merges it.`,
    "",
    `- Draft: \`${o.draftId}\``,
    `- SHA-256 of the approved file: \`${o.sha256}\``,
  ].join("\n");
  return { ok: true, pr: await o.github.openPr(branch, `Outcome: ${o.title}`, body) };
}

const openOn = async (github: GitHubProjectWrite, branch: string) => ((await github.openBranches?.()) ?? []).includes(branch);

/** J-179: opens one pull request that makes exactly the change the owner was shown. */
export async function openAnswerPr(o: { change: AnswerChange; question: Pick<Question, "id" | "project" | "subject">; github: GitHubProjectWrite; now: Date }): Promise<{ ok: true; pr: string } | { ok: false; reason: string }> {
  const { change: c } = o;
  const branch = `answer/${c.file}-${c.sha256.slice(0, 32)}`;
  if (await openOn(o.github, branch)) return { ok: false, reason: ANSWER_REFUSALS.alreadyAnswered };
  if (await anotherWaits(o.github, c.file)) return { ok: false, reason: ANSWER_REFUSALS.anotherWaits };
  const before = await o.github.readMain(c.path);
  const after = withAnswer(before?.text, c, o.now);
  if (after === undefined) return { ok: false, reason: ANSWER_REFUSALS.alreadyAnswered };
  const base = await o.github.mainSha();
  try {
    await o.github.createBranch(branch, base);
  } catch (e) {
    if ((e as { name?: unknown } | null)?.name === "BranchExists") return { ok: false, reason: ANSWER_REFUSALS.alreadyAnswered };
    throw e;
  }
  const title = `Answer: ${o.question.project}, ${o.question.subject}`;
  await o.github.putFile(branch, c.path, after, title, before?.sha);
  return { ok: true, pr: await o.github.openPr(branch, title, [
    "The owner gave this answer in the console (ADR-0049). pusher opened this pull request; the gate merges it.", "",
    `- Entry: \`${o.question.id}\``, `- SHA-256 of the approved change: \`${c.sha256}\``,
  ].join("\n")) };
}

/** J-180: opens one pull request that adds exactly one new project's entry to the budgets. */
export async function openProjectPr(o: { entry: BudgetApproval; sha256: string; github: GitHubProjectWrite }): Promise<{ ok: true; pr: string } | { ok: false; reason: string }> {
  const before = await o.github.readMain(BUDGETS_PATH);
  const after = withProject(before?.text, o.entry);
  if (after === undefined) return { ok: false, reason: PROJECT_REFUSALS.alreadyExists };
  const branch = `project/${o.sha256.slice(0, 32)}`;
  if (!(await openOn(o.github, branch)) && await anotherWaits(o.github, "budgets")) return { ok: false, reason: ANSWER_REFUSALS.anotherWaits };
  const base = await o.github.mainSha();
  try {
    await o.github.createBranch(branch, base);
  } catch (e) {
    if ((e as { name?: unknown } | null)?.name === "BranchExists") return { ok: false, reason: PROJECT_REFUSALS.alreadyOpen };
    throw e;
  }
  const title = `Project: ${o.entry.product}`;
  await o.github.putFile(branch, BUDGETS_PATH, after, title, before?.sha);
  return { ok: true, pr: await o.github.openPr(branch, title, [
    "The owner started this project in the console (ADR-0049). pusher opened this pull request; the gate merges it.", "",
    `- SHA-256 of the approved entry: \`${o.sha256}\``,
  ].join("\n")) };
}

type Log = (line: string) => void;

/** pusher's handler: front's approval handler invokes it with { session, draftId, sha256, path }, the file as the owner was shown it. */
export function pusherApp(d: {
  signingKey(): Promise<string>; ownerId: number; repository: string;
  drafts: { get(id: string): Promise<DraftLike | undefined> };
  github(): Promise<GitHubWrite>; /** For starting a project (J-180) and for answers (J-179). */ projects?(): Promise<GitHubProjectWrite>; /** J-239: an outcome needs a settled map. */ mapped?: boolean; /** J-247: and says what it promises. */ promised?: boolean; now(): Date; log: Log;
}) {
  return async function handle(event: any): Promise<{ ok: true; pr: string } | { ok: false; reason: string }> {
    const g = guard("pusher", event, { signingKey: await d.signingKey(), ownerId: d.ownerId, now: d.now(), log: d.log });
    if (!g.ok) return { ok: false, reason: "no_valid_session" };
    if (event?.project !== undefined && d.projects !== undefined) {
      const change = projectChange((event.project ?? {}) as ProjectRequest, { factoryRepository: d.repository, now: d.now() });
      const r = !change.ok ? change
        : change.sha256 !== event.sha256 ? { ok: false as const, reason: PROJECT_REFUSALS.changedAfterApproval }
        : await openProjectPr({ entry: change.entry, sha256: change.sha256, github: await d.projects() });
      d.log(JSON.stringify({ fn: "pusher", event: "project", ...(r.ok ? { outcome: "opened", pr: r.pr } : { outcome: "refused", reason: r.reason }) }));
      return r;
    }
    if (event?.answer !== undefined && d.projects !== undefined) {
      const { question, answer } = (event.answer ?? {}) as { question: Question; answer: Answer };
      const change = answerChange(question, answer, d.now());
      const r = !change.ok ? change
        : change.sha256 !== event.sha256 ? { ok: false as const, reason: ANSWER_REFUSALS.changedAfterApproval }
        : await openAnswerPr({ change, question, github: await d.projects(), now: d.now() });
      d.log(JSON.stringify({ fn: "pusher", event: "answer", ...(change.ok ? { entry: question.id } : {}), ...(r.ok ? { outcome: "opened", pr: r.pr } : { outcome: "refused", reason: r.reason }) }));
      return r;
    }
    if (event?.together !== undefined && d.projects !== undefined) {
      const { project, answers } = event.together ?? {};
      const change = togetherChange(project, answers, d.now());
      const r = !change.ok ? change
        : change.sha256 !== event.sha256 ? { ok: false as const, reason: ANSWER_REFUSALS.changedAfterApproval }
        : await openAnswerPr({ change, question: { id: `findings:${project}`, project, subject: `${answers.length} finding${answers.length === 1 ? "" : "s"}` }, github: await d.projects(), now: d.now() });
      d.log(JSON.stringify({ fn: "pusher", event: "answers", ...(r.ok ? { outcome: "opened", pr: r.pr } : { outcome: "refused", reason: r.reason }) }));
      return r;
    }
    const { draftId, sha256 } = event ?? {};
    const record = (r: { ok: true; pr: string } | { ok: false; reason: string }) => {
      d.log(JSON.stringify(r.ok
        ? { fn: "pusher", event: "approve", draft: draftId, outcome: "opened", pr: r.pr }
        : { fn: "pusher", event: "approve", draft: draftId, outcome: "refused", reason: r.reason }));
      return r;
    };
    if (typeof draftId !== "string" || !UUID.test(draftId) || typeof sha256 !== "string" || !SHA256.test(sha256)) {
      return record({ ok: false, reason: REFUSALS.badRequest });
    }
    const checked = checkDraft(await d.drafts.get(draftId), sha256, d.repository);
    if (!checked.ok) return record(checked);
    let path = checked.path;
    if (d.projects !== undefined) {
      const github = await d.projects();
      const next = await nextVersion(path, checked.content, async (p) => (await github.readMain(p))?.text);
      if ("reason" in next) return record({ ok: false, reason: next.reason });
      // The owner approved the file they were shown, its name included.
      if ((event.path ?? path) !== next.path) return record({ ok: false, reason: REFUSALS.changedAfterApproval });
      path = next.path;
    }
    if (d.mapped === true && mapProblem(path, checked.content) !== undefined) return record({ ok: false, reason: REFUSALS.notMapped });
    if (d.promised === true && promisesProblem(path, checked.content) !== undefined) return record({ ok: false, reason: REFUSALS.notPromised });
    const version = path === checked.path ? "" : /-v[0-9]+(?=\.md$)/.exec(path)![0];
    return record(await openOutcomePr({ draftId, sha256, path, content: checked.content, title: checked.title, branch: `outcome/${draftId}${version}`, github: await d.github() }));
  };
}
