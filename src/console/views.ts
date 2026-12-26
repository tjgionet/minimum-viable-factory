// J-178 (ADR-0049): the console's two views of one person's two jobs, and the choice of project. The views grant nothing:
// they only choose what the page shows. Tests: tests/J-178.
import { monthBudget, type BudgetApproval } from "../run/month-budget.ts";
import { replayState } from "../store/records.ts";
import type { StatusSource } from "./status.ts";

export type View = "owner" | "manager";
const LABEL: Record<View, string> = { owner: "Outcome owner", manager: "Factory manager" };

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The toggle and the drop-down. Each link keeps the project; choosing a project keeps the view. */
export function projectsNav(view: View, p: { repository: string; all: readonly string[]; listed: boolean }): string {
  const link = (v: View) =>
    `<a href="${escape(`/?${new URLSearchParams({ view: v, project: p.repository })}`)}" data-view="${v}"${v === view ? ' aria-current="page"' : ""}>${LABEL[v]}</a>`;
  return `<nav id="views">${link("owner")} | ${link("manager")}</nav>` +
    `<p><label for="project">Project</label> <select id="project">` +
    p.all.map((r) => `<option value="${escape(r)}"${r === p.repository ? " selected" : ""}>${escape(r)}</option>`).join("") + `</select></p>` +
    (p.listed ? "" : `<p>The list of projects is unavailable: it could not be read. Try again.</p>`);
}

export type Spending = { repository: string; budget: number | undefined; spent: number; left: number } | { repository: string; unavailable: true };

/** A project's month. Only its runs are read. One that cannot be read says so and does not hide the others. */
export async function spendingOf(o: { repository: string; source: StatusSource; budgets: readonly BudgetApproval[] | undefined; now: Date; failed: (e: unknown) => void }): Promise<Spending> {
  if (o.budgets === undefined) return { repository: o.repository, unavailable: true };
  try {
    const store = await replayState(async (f) => (f === "runs.jsonl" ? o.source.stateFile(f) : undefined));
    const { budget, spent, left } = monthBudget({ product: o.repository, budgets: o.budgets, runs: await store.listRuns(), now: o.now });
    return { repository: o.repository, budget, spent, left };
  } catch (e) {
    o.failed(e);
    return { repository: o.repository, unavailable: true };
  }
}

export function renderSpending(rows: readonly Spending[], now: Date): string {
  const row = (r: Spending) => {
    const name = `<th scope="row">${escape(r.repository)}</th>`;
    if ("unavailable" in r) return `<tr data-project="${escape(r.repository)}" data-unavailable="true">${name}<td colspan="3">Unavailable: its records or the budgets could not be read.</td></tr>`;
    const budget = r.budget === undefined ? "none" : r.budget.toFixed(2);
    const left = r.budget === undefined ? "none" : r.left.toFixed(2);
    return `<tr data-project="${escape(r.repository)}" data-budget-usd="${budget}" data-spent-usd="${r.spent.toFixed(2)}" data-left-usd="${left}">${name}` +
      `<td>${r.budget === undefined ? "No budget: no paid run starts" : `$${budget}`}</td><td>$${r.spent.toFixed(2)}</td><td>${r.budget === undefined ? "" : `$${left}`}</td></tr>`;
  };
  return `<section id="spending"><h2>Spending in ${now.toISOString().slice(0, 7)} (UTC)</h2><table><thead><tr>` +
    ["Project", "Budget", "Spent by the factory's runs", "Left"].map((h) => `<th scope="col">${h}</th>`).join("") +
    `</tr></thead><tbody>${rows.map(row).join("")}</tbody></table></section>`;
}
