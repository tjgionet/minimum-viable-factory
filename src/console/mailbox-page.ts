// J-179 (ADR-0049 points 2 and 3): the mailbox on the factory manager's page. Each entry has its evidence, what is blocked and
// the answers allowed; its script shows the exact change, and sends its hash back when the owner confirms. Tests: tests/J-179.
import type { AnswerKind } from "./answer.ts";
import type { Entry, Mailbox, Together } from "./mailbox.ts";
import { MAX_ANSWER } from "../reviewer/waiting.ts";
import { by, canWait, forOutcomeOwner, shortName, type Tone } from "./now.ts";

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** What an entry is, in a word or two, and its colour (J-229). */
const IS: Record<Entry["kind"], { word: string; tone: Tone }> = {
  mandate: { word: "A rule is broken", tone: "stop" }, budget: { word: "Out of money", tone: "stop" }, stalled: { word: "Stopped", tone: "stop" },
  job: { word: "Needs your answer", tone: "need" }, "follow-up": { word: "Can wait", tone: "quiet" }, runs: { word: "", tone: "quiet" }, replacement: { word: "Needs your yes", tone: "need" },
};

const ANSWER: Record<AnswerKind, { button: string; fields: string }> = {
  waive: { button: "Waive it", fields: `<label>Until <input name="expires" type="date" required></label> <label>Because <input name="reason" maxlength="1000" size="50" required></label>` },
  month: { button: "Set the monthly budget", fields: `<label>Every month from this one, in dollars <input name="usd" type="number" min="0.01" step="0.01" required></label>` },
  extra: { button: "Add to this month", fields: `<label>This month only, in dollars <input name="usd" type="number" min="0.01" step="0.01" required></label>` },
  "send-back": { button: "Send it back", fields: `<label>With this <input name="reason" maxlength="1000" size="60" required></label>` },
  accept: { button: "Accept it as work", fields: `<label>Because <input name="reason" maxlength="1000" size="50" required></label>` },
  stop: { button: "Stop its runs", fields: `<label>Because <input name="reason" maxlength="1000" size="50" required></label>` },
  start: { button: "Start its runs again", fields: `<label>Because <input name="reason" maxlength="1000" size="50" required></label>` },
  replace: { button: "Approve the new rule", fields: "" },
  dismiss: { button: "Dismiss it", fields: `<label>Because <input name="reason" maxlength="1000" size="50" required></label>` },
};

/** J-196: one project's findings, each with an answer made ready, confirmed once. Advice waits for no one, so it starts as left alone. */
function renderTogether(t: Together, link: (url: string) => string): string {
  const jobs = [...new Set(t.findings.map((f) => f.job))];
  const finding = (f: Together["findings"][number]) => {
    const option = (value: string, says: string) => `<option value="${value}"${value === (f.kind === "advice" ? "leave" : "answer") ? " selected" : ""}>${says}</option>`;
    return `<li data-finding="${f.id}" data-job="${escape(f.job)}">${f.kind === "challenge" ? `<p data-by="ai">${by("ai")}` : `<p>${by("code")} `}${escape(f.text)}${f.url === undefined ? "" : link(f.url)}</p>` +
      `<label>Decision <select>${option("answer", f.kind === "advice" ? "Tell its next tries" : "Answer it")}${f.kind === "challenge" ? option("dismiss", "Dismiss it") : ""}${option("leave", "Leave it for now")}</select></label> ` +
      `<label>Your words <textarea rows="3" cols="70" maxlength="${MAX_ANSWER}">${escape(f.suggested)}</textarea></label></li>`;
  };
  return `<form data-together="${escape(t.project)}"${t.findings.some((f) => f.kind !== "advice") ? "" : " data-tip"}>${t.findings.some((f) => f.kind !== "advice") ? `<span class="is" data-tone="need">Needs your answer</span>` : ""}<h3>${escape(shortName(t.project))}: answer its questions together</h3>` +
    `<p>Each answer is a suggestion made from the finding. Change it, or dismiss the finding and say why. A job goes back once all its findings are answered.</p>` +
    jobs.map((j) => { const of = t.findings.filter((f) => f.job === j); return `<h4>${escape(`${j}: ${of[0]!.title}`)}${of[0]!.kind === "advice" ? " (still being tried)" : ""}</h4>${of[0]!.cause === undefined ? "" : `<ul>${of[0]!.cause.map((c) => `<li data-by="ai">${by("ai")}${escape(c.text)}</li>`).join("")}</ul>`}<ul>${of.map(finding).join("")}</ul>`; }).join("") +
    `<button type="submit">Show the change</button><div data-change hidden><p>This will be added to <span data-path></span>:</p><pre></pre><button type="button">Confirm them all</button></div><p data-said aria-live="polite"></p></form>`;
}

const link = (url: string) => (/^https:\/\/github\.com\//.test(url) ? ` <a href="${escape(url)}" target="_blank" rel="noopener noreferrer">See it on GitHub</a>` : "");
const chip = (e: Entry) => {
  const { word, tone } = e.kind === "runs" ? (e.answers.includes("start") ? { word: "Stopped", tone: "stop" } : { word: "Running", tone: "done" }) : IS[e.kind];
  return (canWait(e) ? "" : `<span class="is" data-tone="${tone}">${word}</span>`) + (e.kind === "runs" || e.evidence.length === 0 || e.evidence.some((v) => v.by === "ai") ? "" : by("code"));
};
// The first pieces of evidence are enough to decide by; the rest is one press away.
const facts = (e: Entry) => {
  const lines = e.evidence.map((v) => `<li${v.by === "ai" ? ` data-by="ai">${by("ai")}` : ">"}${escape(v.text)}${v.url === undefined ? "" : link(v.url)}</li>`), more = lines.length > 3 ? lines.splice(2) : [];
  return (lines.length === 0 ? "" : `<ul>${lines.join("")}</ul>`) + (more.length === 0 ? "" : `<details class="more"><summary>Show ${more.length} more</summary><ul>${more.join("")}</ul></details>`);
};
const article = (e: Entry) =>
  `<article data-entry="${e.id}" data-kind="${e.kind}" data-project="${escape(e.project)}">` +
    (canWait(e) ? `<details class="more"><summary>${escape(shortName(e.project))}: ${escape(e.title.replace(/^Follow-up: /, ""))}</summary>${chip(e)}` : `${chip(e)}<h3>${escape(shortName(e.project))}${e.kind === "runs" ? "" : `: ${escape(e.title)}`}</h3>`) + `<p>${escape(e.blocked)}</p>` +
    facts(e) + (e.answers.length === 0 ? "" : `<div class="answers">${e.answers.map((a) => (ANSWER[a].fields === "" ? `<form data-answer="${a}"><button type="submit">${ANSWER[a].button}</button></form>`
  : `<details class="answer" name="${e.id}"><summary>${ANSWER[a].button}</summary><form data-answer="${a}">${ANSWER[a].fields} <button type="submit">Show the exact change</button></form></details>`)).join("")}</div>`) +
    `<div data-change hidden><p>Check it, then confirm. This will be added to <span data-path></span>:</p><pre></pre><button type="button">Confirm</button></div><p data-said aria-live="polite"></p>${canWait(e) ? "</details>" : ""}</article>`;

/** J-232: the questions about what one product does, for its outcome owner. */
export function renderYours(m: Mailbox | undefined, project: string): string {
  const own = (m?.entries ?? []).filter((e) => forOutcomeOwner(e) && e.project.toLowerCase() === project.toLowerCase());
  return own.length === 0 ? "" : `<section id="yours"><h2>Needs your decision</h2>${own.map((e) => article(e)).join("")}</section>`;
}

/** between: what the page shows after what cannot wait and before what can. */
export function renderMailbox(m: Mailbox | undefined, between = ""): string {
  const open = `<section id="mailbox"><h2>Needs your decision</h2>`;
  if (m === undefined) return `${open}<p>Unavailable: what waits for you could not be read. Try again.</p></section>${between}`;
  const together = (e: Entry) => e.kind === "job" && m.together?.some((t) => t.project === e.project) === true;
  const later = m.entries.filter(canWait);
  // Advice is on a job still being tried, so nothing waits for it; a project's findings are answered together when one of them does.
  const held = (m.together ?? []).filter((t) => t.findings.some((f) => f.kind !== "advice")), tips = (m.together ?? []).filter((t) => !held.includes(t));
  return open + (m.entries.length === later.length + m.entries.filter(forOutcomeOwner).length && m.unread.length === 0 ? "<p>Nothing.</p>" : "") +
    m.unread.map((p) => `<p data-unread="${escape(p)}">${escape(p)} could not be read, so what waits there is not shown. Try again.</p>`).join("") +
    held.map((t) => renderTogether(t, link)).join("") +
    m.entries.filter((e) => !together(e) && !canWait(e) && !forOutcomeOwner(e)).map(article).join("") +
    (m.entries.some(together) ? `<details><summary>Or send these jobs back one at a time</summary>${m.entries.filter(together).map(article).join("")}</details>` : "") + `</section>` +
    (m.controls === undefined || m.controls.length === 0 ? "" : `<section id="runs"><h2>Automatic runs</h2><p class="why">While these run, the factory plans and builds what you approved, up to each project's budget.</p>${m.controls.map(article).join("")}</section>`) + between +
    (later.length + tips.length === 0 ? "" : `<section id="later"><h2>When you have time</h2><p class="why">What the factory noticed about its own work. Nothing waits for these. Open one to accept it as work or dismiss it.</p>${later.map(article).join("")}${tips.map((t) => `<details class="more"><summary>${escape(shortName(t.project))}: say something to the jobs still being tried</summary>${renderTogether(t, link)}</details>`).join("")}</section>`);
}

export const MAILBOX_SCRIPT = `
const SAY = { bad_amount: "The amount must be positive, in dollars and cents.", bad_reason: "Give a reason, in plain text.", bad_day: "Choose a day after today.", entry_changed: "This has changed since the page was loaded. Reload it and look again.", changed_after_approval: "The change is not the one you were shown. Look at it again.", already_answered: "This is answered already, and waits for the gate.", another_change_waits: "Another change to the same file waits for the gate. Answer again once it is merged, or, if you closed its pull request, once you delete its branch." };
const opened = (said, pr) => {
  const link = (href, text) => { const a = document.createElement("a"); a.href = href; a.textContent = text; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; };
  // The console cannot start a run (ADR-0014): the owner does, on GitHub's own page.
  said.append(link(pr, "Pull request opened"), ". To apply it now, ", link(pr.replace(/\\/pull\\/[0-9]+$/, "/actions/workflows/apply-answers.yml"), "press Run workflow in GitHub"), "; otherwise the gate applies it on its schedule.");
};
for (const entry of document.querySelectorAll("[data-entry]")) {
  const box = entry.querySelector("[data-change]"), said = entry.querySelector("[data-said]"), confirm = box.querySelector("button");
  let shown = null;
  const ask = async (body) => {
    said.textContent = "Working...";
    const res = await fetch("/answer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const r = res ? await res.json().catch(() => ({})) : {};
    said.textContent = r.ok ? "" : SAY[r.reason] || "Refused (" + (r.reason || (res ? res.status : "no connection")) + ").";
    if (res && res.status === 401) signedOut(said);
    return r;
  };
  for (const form of entry.querySelectorAll("form")) {
    form.addEventListener("input", () => { shown = null; box.hidden = true; });
    form.addEventListener("submit", async (e) => {
      e.preventDefault(); shown = null; box.hidden = true;
      const answer = { answer: form.dataset.answer };
      for (const f of form.querySelectorAll("input")) answer[f.name] = f.name === "usd" ? Number(f.value) : f.value;
      const r = await ask({ entry: entry.dataset.entry, answer });
      if (!r.ok) return;
      shown = { entry: entry.dataset.entry, answer, sha256: r.sha256 };
      box.querySelector("[data-path]").textContent = r.path; box.querySelector("pre").textContent = r.change; confirm.disabled = false; box.hidden = false;
    });
  }
  confirm.addEventListener("click", async () => {
    if (!shown) return;
    confirm.disabled = true;
    const r = await ask(shown);
    if (!r.ok) { confirm.disabled = false; return; }
    box.hidden = true;
    opened(said, r.pr);
  });
}
for (const form of document.querySelectorAll("[data-together]")) {
  const box = form.querySelector("[data-change]"), said = form.querySelector("[data-said]"), confirm = box.querySelector("button");
  const findings = [...form.querySelectorAll("[data-finding]")];
  let shown = null;
  const hide = () => { shown = null; box.hidden = true; };
  const show = async (body) => {
    said.textContent = "Working...";
    const res = await fetch("/answers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const r = res ? await res.json().catch(() => ({})) : {};
    const left = [...new Set((r.left || []).map((l) => l.job + (l.why === "changed" ? ": a finding has changed since the page was loaded" : ": another of its findings has no answer")))];
    said.textContent = (r.ok ? "" : (SAY[r.reason] || "Refused (" + (r.reason || (res ? res.status : "no connection")) + ").") + " ") + (left.length ? "Left out: " + left.join("; ") + "." : "");
    if (res && res.status === 401) signedOut(said);
    return r;
  };
  for (const f of findings) {
    const choice = f.querySelector("select"), words = f.querySelector("textarea"), suggested = words.value;
    choice.addEventListener("change", () => {
      // The suggestion answers the finding; it is no reason to dismiss it.
      if (choice.value === "dismiss" && words.value === suggested) words.value = "";
      if (choice.value === "answer" && words.value === "") words.value = suggested;
    });
  }
  form.addEventListener("input", hide);
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); hide();
    const answers = findings.map((f) => ({ job: f.dataset.job, finding: f.dataset.finding, answer: f.querySelector("select").value, reason: f.querySelector("textarea").value })).filter((a) => a.answer !== "leave");
    if (answers.length === 0) { said.textContent = "Nothing is answered yet."; return; }
    const body = { project: form.dataset.together, answers }, r = await show(body);
    if (!r.ok) return;
    shown = { ...body, sha256: r.sha256 };
    box.querySelector("[data-path]").textContent = r.path; box.querySelector("pre").textContent = r.change; confirm.disabled = false; box.hidden = false;
  });
  confirm.addEventListener("click", async () => {
    if (!shown) return;
    confirm.disabled = true;
    const r = await show(shown);
    if (!r.ok) { confirm.disabled = false; return; }
    box.hidden = true; opened(said, r.pr);
  });
}`;
