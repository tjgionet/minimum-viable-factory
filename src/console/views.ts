// J-178 (ADR-0049): the console's two views of one person's two jobs, and the choice of project. The views grant nothing:
// they only choose what the page shows. A third page starts a project (J-180). Tests: tests/J-178, tests/J-180.
import { TEMPLATE_REPOSITORY } from "../config.ts";
import { monthBudget, type BudgetApproval } from "../run/month-budget.ts";
import { replayState } from "../store/records.ts";
import type { Step, StepId } from "../run/project-steps.ts";
import type { ChatLedger } from "./chat-budget.ts";
import type { StatusSource } from "./status.ts";
import { shortName } from "./now.ts";

export type View = "owner" | "manager" | "new";
const LABEL: Record<View, string> = { owner: "Outcome owner", manager: "Factory manager", new: "New project" };

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The toggle and the drop-down. Each link keeps the project; choosing a project keeps the view. */
export function projectsNav(view: View, p: { repository: string; all: readonly string[]; listed: boolean; /** How many entries wait for the owner; undefined when that is not known (J-179). */ waiting?: number | undefined; /** How many of the outcome owner's questions are open (J-232). */ asks?: number | undefined }): string {
  const link = (v: View) =>
    `<a href="${escape(`/?${new URLSearchParams({ view: v, project: p.repository })}`)}" data-view="${v}"${v === view ? ' aria-current="page"' : ""}>${LABEL[v]}${v === "manager" && p.waiting !== undefined ? ` (<span data-waiting="${p.waiting}">${p.waiting} waiting</span>)` : v === "owner" && p.asks ? ` (<span data-waiting="${p.asks}">${p.asks} waiting</span>)` : ""}</a>`;
  return `<nav id="views">${link("owner")}${link("manager")}</nav>` +
    `<p class="pick"><label for="project">Project</label> <select id="project">` +
    p.all.map((r) => `<option value="${escape(r)}"${r === p.repository ? " selected" : ""}>${escape(p.all.filter((x) => shortName(x) === shortName(r)).length > 1 ? r : shortName(r))}</option>`).join("") + `</select> ${link("new")}</p>` +
    (p.listed ? "" : `<p>The list of projects is unavailable: it could not be read. Try again.</p>`);
}

export type Spending = { repository: string; budget: number | undefined; /** By its runs and its chat (J-181). */ spent: number; chat?: number; left: number } | { repository: string; unavailable: true };

/** A project's month. Only its runs, and what its chat has spent, are read. One that cannot be read says so and does not hide the others. */
export async function spendingOf(o: { repository: string; source: StatusSource; budgets: readonly BudgetApproval[] | undefined; now: Date; failed: (e: unknown) => void; chat?: ChatLedger }): Promise<Spending> {
  if (o.budgets === undefined) return { repository: o.repository, unavailable: true };
  try {
    const store = await replayState(async (f) => (f === "runs.jsonl" ? o.source.stateFile(f) : undefined));
    const month = o.now.toISOString().slice(0, 7);
    const [table, byRuns] = o.chat === undefined ? [] : await Promise.all([o.chat.spent(o.repository, month), o.chat.byRuns(o.repository, month)]);
    const { budget, spent, left } = monthBudget({ product: o.repository, budgets: o.budgets, runs: await store.listRuns(), ...(table === undefined ? {} : { tableUsd: table }), now: o.now });
    return { repository: o.repository, budget, spent, ...(table === undefined ? {} : { chat: Math.max(0, table - byRuns!) }), left };
  } catch (e) {
    o.failed(e);
    return { repository: o.repository, unavailable: true };
  }
}

export function renderSpending(rows: readonly Spending[], now: Date): string {
  const row = (r: Spending) => {
    const name = `<th scope="row">${escape(shortName(r.repository))}</th>`;
    if ("unavailable" in r) return `<tr data-project="${escape(r.repository)}" data-unavailable="true">${name}<td colspan="3">Unavailable: its records or the budgets could not be read.</td></tr>`;
    const budget = r.budget === undefined ? "none" : r.budget.toFixed(2);
    const left = r.budget === undefined ? "none" : r.left.toFixed(2);
    const tone = r.budget === undefined || r.left <= 0 ? "stop" : r.left < r.budget * 0.2 ? "need" : "go";
    return `<tr data-tone="${tone}" data-project="${escape(r.repository)}" data-budget-usd="${budget}" data-spent-usd="${r.spent.toFixed(2)}" data-left-usd="${left}"${r.chat === undefined ? "" : ` data-chat-usd="${r.chat.toFixed(2)}"`}>${name}` +
      `<td>${r.budget === undefined ? "No budget: no paid run starts" : `$${budget}`}</td><td>$${r.spent.toFixed(2)}${r.chat ? ` ($${r.chat.toFixed(2)} by the chat)` : ""}</td><td>${r.budget === undefined ? "" : `$${left}<progress max="${budget}" value="${Math.min(r.spent, r.budget).toFixed(2)}">$${r.spent.toFixed(2)} of $${budget}</progress>`}</td></tr>`;
  };
  return `<section id="spending"><h2>Money</h2><p class="why">Spending in ${now.toISOString().slice(0, 7)} (UTC). A project whose budget is used up stops until the next month, or until you add to it.</p><div class="wide"><table><thead><tr>` +
    ["Project", "Budget", "Spent", "Left"].map((h) => `<th scope="col">${h}</th>`).join("") +
    `</tr></thead><tbody>${rows.map(row).join("")}</tbody></table></div></section>`;
}

/** J-180: the page that starts a project. Its script asks front for the exact change, shows it, and sends its hash back. */
export function newProjectPage(owner: string): string {
  return `<section id="new"><h2>New project</h2><p class="why">Name its repository and say what it may spend. You see the exact change before anything happens.</p><form id="start">` +
    `<p><label for="repository">Repository (owner/name)</label> <input id="repository" value="${escape(owner)}/" autocomplete="off" spellcheck="false"></p>` +
    `<p><label for="usd">Budget in dollars</label> <input id="usd" type="number" min="0.01" step="0.01"></p>` +
    `<p><label for="every">For</label> <select id="every"><option value="month">every month</option><option value="once">this month only</option></select></p>` +
    `<button type="submit">Show what will change</button></form>` +
    `<div id="change" hidden><p>This will be added to the factory's budgets:</p><pre id="entry"></pre><button id="create" type="button">Start the project</button></div>` +
    `<p id="started" aria-live="polite"></p></section>`;
}

export const NEW_PROJECT_SCRIPT = `
const start = document.getElementById("start"), change = document.getElementById("change"), started = document.getElementById("started"), create = document.getElementById("create");
const WHY = { bad_repository: "The repository must be owner/name.", factory_repository: "That is the factory's own repository.", bad_amount: "The budget must be a positive amount, in dollars and cents.", already_exists: "That project exists already.", already_open: "That project is already being started.", another_change_waits: "Another change to the budgets waits for the gate. Start the project once it is merged.", changed_after_approval: "The change is no longer the one shown. Show it again.", projects_unavailable: "The list of projects could not be read. Try again." };
let shown = null;
const ask = async (body) => {
  const res = await fetch("/project", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const r = await res.json().catch(() => ({}));
  return r.ok ? r : { ok: false, out: res.status === 401, why: WHY[r.reason] || "Refused (" + (r.reason || res.status) + ")." };
};
start.addEventListener("input", () => { shown = null; change.hidden = true; });
start.addEventListener("submit", async (e) => {
  e.preventDefault(); started.textContent = "";
  const project = { repository: document.getElementById("repository").value.trim(), usd: Number(document.getElementById("usd").value), every: document.getElementById("every").value };
  const r = await ask(project);
  if (!r.ok) { change.hidden = true; if (r.out) signedOut(started); else started.textContent = r.why; return; }
  shown = { ...project, sha256: r.sha256 };
  document.getElementById("entry").textContent = r.change; create.disabled = false; change.hidden = false;
});
create.addEventListener("click", async () => {
  if (!shown) return;
  create.disabled = true; started.textContent = "Opening the pull request...";
  const r = await ask(shown);
  if (!r.ok) { if (r.out) signedOut(started); else started.textContent = r.why; create.disabled = false; return; }
  const a = document.createElement("a"); a.href = r.pr; a.textContent = "Pull request opened"; a.target = "_blank"; a.rel = "noopener noreferrer";
  started.textContent = ""; started.append(a, ". The gate merges it within about half an hour. The project is then in the list, and the factory manager's view shows its setup steps.");
});`;

const STEP: Record<StepId, { what: string; how: (r: string) => { url?: string; text: string } }> = {
  "repository": { what: "The repository exists and is public", how: (r) => ({ url: `https://github.com/new?${new URLSearchParams({ owner: r.split("/")[0]!, name: r.split("/")[1]!, visibility: "public", template_owner: TEMPLATE_REPOSITORY.split("/")[0]!, template_name: TEMPLATE_REPOSITORY.split("/")[1]! })}`, text: "Create it from the template GitHub shows as chosen: that adds the starter files." }) },
  "starter-files": { what: "It has the factory's starter files", how: (r) => ({ text: `They come with the template. If you created the repository empty, run this in the factory's folder on your computer: npm run setup:product -- --repository ${r} --apply` }) },
  "main-protected": { what: "Its main is protected", how: (r) => ({ url: `https://github.com/${r}/settings/rules/new?target=branch&enforcement=active`, text: "Target main. Turn on: restrict deletions, require a pull request before merging, block force pushes." }) },
  "gate-app": { what: "The gate app is installed on it", how: () => ({ url: "https://github.com/settings/installations", text: "Configure the gate app and add this repository to the selected ones. Never the factory's." }) },
  "records-protected": { what: "Its records branch is protected", how: (r) => ({ url: `https://github.com/${r}/settings/rules/new?target=branch&enforcement=active`, text: "Target factory-state. Turn on: restrict creations, updates and deletions, block force pushes. Add the gate app and yourself to the bypass list." }) },
};

export type Setup = { repository: string; steps: readonly Step[] } | { repository: string; unavailable: true };

/** J-180: what is left to set up, for each project that has not started. A step that cannot be read from here says so. */
export function renderSetup(projects: readonly Setup[]): string {
  if (projects.length === 0) return "";
  const step = (r: string, s: Step) => {
    const how = STEP[s.id].how(r);
    const state = s.done === true ? "Done" : s.done === false ? "To do" : "Cannot be checked from here";
    return `<li data-step="${s.id}" data-done="${s.done ?? "unknown"}"><span class="is" data-tone="${s.done === true ? "done" : s.done === false ? "need" : "quiet"}">${state}</span> ${STEP[s.id].what}.` +
      (s.done === true ? "" : ` ${escape(how.text)}${how.url === undefined ? "" : ` <a href="${escape(how.url)}" target="_blank" rel="noopener noreferrer">Open on GitHub</a>`}`) + `</li>`;
  };
  return `<section id="setup"><h2>Finish setting up</h2>` + projects.map((p) => `<article data-setup="${escape(p.repository)}"><h3>${escape(p.repository)}</h3>` +
    ("unavailable" in p ? `<p>Unavailable: GitHub could not be read. Try again.</p>`
      : `<p>Not ready: a run stops before it spends anything until every step is done.</p><ol>${p.steps.map((s) => step(p.repository, s)).join("")}</ol>`) + `</article>`).join("") + `</section>`;
}
