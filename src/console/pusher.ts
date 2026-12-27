// J-703 (part A): pusher, the console's pull-request function (PRD-007, ADR-0014, ADR-0021 points 4 and 5, ADR-0022).
// It runs no model. It takes the owner's session, a draft ID and the hash of what the owner was shown, checks the
// draft in code, and opens a pull request that adds exactly that file under outcomes/. It never writes to main and
// never merges. Every action is one log line with its draft and result. Tests: tests/J-703/pusher.test.ts.
import { guard } from "./session.ts";
import { parseOutcome } from "../outcomes/parse.ts";
import { BUDGETS_PATH, projectChange, PROJECT_REFUSALS, withProject, type ProjectRequest } from "./project.ts";
import type { BudgetApproval } from "../run/month-budget.ts";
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
  alreadyExists: "already_exists",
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
}

/** Opens one pull request adding exactly the approved file, on the draft's own branch. */
export async function openOutcomePr(o: { draftId: string; sha256: string; path: string; content: string; title: string; github: GitHubWrite }):
  Promise<{ ok: true; pr: string } | { ok: false; reason: Refusal }> {
  if (await o.github.fileExists(o.path)) return { ok: false, reason: REFUSALS.alreadyExists };
  const branch = `outcome/${o.draftId}`;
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

/** J-180: opens one pull request that adds exactly one new project's entry to the budgets. */
export async function openProjectPr(o: { entry: BudgetApproval; sha256: string; github: GitHubProjectWrite }): Promise<{ ok: true; pr: string } | { ok: false; reason: string }> {
  const before = await o.github.readMain(BUDGETS_PATH);
  const after = withProject(before?.text, o.entry);
  if (after === undefined) return { ok: false, reason: PROJECT_REFUSALS.alreadyExists };
  const branch = `project/${o.sha256.slice(0, 32)}`;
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

/** pusher's handler: front's approval handler invokes it with { session, draftId, sha256 }. */
export function pusherApp(d: {
  signingKey(): Promise<string>; ownerId: number; repository: string;
  drafts: { get(id: string): Promise<DraftLike | undefined> };
  github(): Promise<GitHubWrite>; /** For starting a project (J-180). */ projects?(): Promise<GitHubProjectWrite>; now(): Date; log: Log;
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
    return record(await openOutcomePr({ draftId, sha256, path: checked.path, content: checked.content, title: checked.title, github: await d.github() }));
  };
}
