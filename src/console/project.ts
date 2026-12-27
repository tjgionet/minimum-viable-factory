// J-180 (ADR-0049, ADR-0048): starting a project is one entry in the owner's budgets, for one new repository. front shows
// the entry, pusher makes the same entry again and compares, and the gate checks that nothing else changed. Tests: tests/J-180.
import { sha256Hex } from "./diff.ts";
import { parseBudgets, type BudgetApproval } from "../run/month-budget.ts";

export const BUDGETS_PATH = "enterprise/budgets.json";

export const PROJECT_REFUSALS = {
  badRepository: "bad_repository",
  factoryRepository: "factory_repository",
  badAmount: "bad_amount",
  badRequest: "bad_request",
  alreadyExists: "already_exists",
  alreadyOpen: "already_open",
  changedAfterApproval: "changed_after_approval",
} as const;
export type ProjectRefusal = (typeof PROJECT_REFUSALS)[keyof typeof PROJECT_REFUSALS];

/** What the owner enters. every: "month" for each month from this one on, "once" for this month only. */
export interface ProjectRequest { repository: unknown; usd: unknown; every: unknown }

const REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const REASON = "Set in the console when the project was started.";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The entry a request makes, as text and as the hash the owner approves. Depends only on the request and the day. */
export function projectChange(r: ProjectRequest, o: { factoryRepository: string; now: Date }):
  { ok: true; entry: BudgetApproval; text: string; sha256: string } | { ok: false; reason: ProjectRefusal } {
  const refuse = (reason: ProjectRefusal) => ({ ok: false as const, reason });
  const { repository, usd, every } = r;
  if (typeof repository !== "string" || !REPOSITORY.test(repository) || /\/\.{1,2}$/.test(repository)) return refuse(PROJECT_REFUSALS.badRepository);
  if (same(repository, o.factoryRepository)) return refuse(PROJECT_REFUSALS.factoryRepository);
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0 || Number(usd.toFixed(2)) !== usd) return refuse(PROJECT_REFUSALS.badAmount);
  if (every !== "month" && every !== "once") return refuse(PROJECT_REFUSALS.badRequest);
  const on = o.now.toISOString().slice(0, 10);
  const approval = { approvedBy: "owner", reason: REASON, on };
  const entry: BudgetApproval = every === "month"
    ? { product: repository, monthlyUsd: usd, from: on.slice(0, 7), ...approval }
    : { product: repository, extraUsd: usd, month: on.slice(0, 7), ...approval };
  const text = JSON.stringify(entry, null, 2);
  return { ok: true, entry, text, sha256: sha256Hex(text) };
}

/** The budgets file with the entry added at its end, or undefined when the project already has one. */
export function withProject(before: string | undefined, entry: BudgetApproval): string | undefined {
  const list = before === undefined ? [] : parseBudgets(before);
  if (list.some((b) => same(b.product, entry.product))) return undefined;
  return JSON.stringify([...list, entry], null, 2) + "\n";
}

/** Whether `after` is exactly `before` with one new project's entry added, as projectChange makes it. */
export function addsOneProject(before: string | undefined, after: string, factoryRepository: string): boolean {
  try {
    const entry = parseBudgets(after).at(-1);
    if (entry === undefined) return false;
    const usd = "monthlyUsd" in entry ? entry.monthlyUsd : entry.extraUsd;
    const made = projectChange({ repository: entry.product, usd, every: "monthlyUsd" in entry ? "month" : "once" }, { factoryRepository, now: new Date(`${entry.on}T00:00:00Z`) });
    return made.ok && withProject(before, made.entry) === after;
  } catch {
    return false;
  }
}
