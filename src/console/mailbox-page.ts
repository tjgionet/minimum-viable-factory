// J-179 (ADR-0049 points 2 and 3): the mailbox on the factory manager's page. Each entry has its evidence, what is blocked and
// the answers allowed; its script shows the exact change, and sends its hash back when the owner confirms. Tests: tests/J-179.
import type { AnswerKind } from "./answer.ts";
import type { Entry, Mailbox } from "./mailbox.ts";

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const ANSWER: Record<AnswerKind, { button: string; fields: string }> = {
  waive: { button: "Waive it", fields: `<label>Until <input name="expires" type="date" required></label> <label>Because <input name="reason" maxlength="1000" size="50" required></label>` },
  month: { button: "Set the monthly budget", fields: `<label>Every month from this one, in dollars <input name="usd" type="number" min="0.01" step="0.01" required></label>` },
  extra: { button: "Add to this month", fields: `<label>This month only, in dollars <input name="usd" type="number" min="0.01" step="0.01" required></label>` },
  "send-back": { button: "Send it back", fields: `<label>With this <input name="reason" maxlength="1000" size="60" required></label>` },
  accept: { button: "Accept it as work", fields: `<label>Because <input name="reason" maxlength="1000" size="50" required></label>` },
  stop: { button: "Stop its runs", fields: `<label>Because <input name="reason" maxlength="1000" size="50" required></label>` },
  start: { button: "Start its runs again", fields: `<label>Because <input name="reason" maxlength="1000" size="50" required></label>` },
  dismiss: { button: "Dismiss it", fields: `<label>Because <input name="reason" maxlength="1000" size="50" required></label>` },
};

export function renderMailbox(m: Mailbox | undefined): string {
  const open = `<section id="mailbox"><h2>Waiting for you</h2>`;
  if (m === undefined) return `${open}<p>Unavailable: what waits for you could not be read. Try again.</p></section>`;
  const link = (url: string) => (/^https:\/\/github\.com\//.test(url) ? ` <a href="${escape(url)}" target="_blank" rel="noopener noreferrer">See it on GitHub</a>` : "");
  const article = (e: Entry) =>
    `<article data-entry="${e.id}" data-kind="${e.kind}" data-project="${escape(e.project)}"><h3>${escape(e.project)}: ${escape(e.title)}</h3><p>${escape(e.blocked)}</p>` +
      `<ul>${e.evidence.map((v) => `<li>${escape(v.text)}${v.url === undefined ? "" : link(v.url)}</li>`).join("")}</ul>` +
      e.answers.map((a) => `<form data-answer="${a}">${ANSWER[a].fields} <button type="submit">${ANSWER[a].button}</button></form>`).join("") +
      `<div data-change hidden><p>This will be added to <span data-path></span>:</p><pre></pre><button type="button">Confirm</button></div><p data-said aria-live="polite"></p></article>`;
  return open + (m.entries.length === 0 && m.unread.length === 0 ? "<p>Nothing.</p>" : "") +
    m.unread.map((p) => `<p data-unread="${escape(p)}">${escape(p)} could not be read, so what waits there is not shown. Try again.</p>`).join("") +
    m.entries.map(article).join("") + `</section>` +
    (m.controls === undefined || m.controls.length === 0 ? "" : `<section id="runs"><h2>Automatic runs</h2>${m.controls.map(article).join("")}</section>`);
}

export const MAILBOX_SCRIPT = `
const SAY = { bad_amount: "The amount must be positive, in dollars and cents.", bad_reason: "Give a reason, in plain text.", bad_day: "Choose a day after today.", entry_changed: "This has changed since the page was loaded. Reload it and look again.", changed_after_approval: "The change is not the one you were shown. Look at it again.", already_answered: "This is answered already, and waits for the gate.", another_change_waits: "Another change to the same file waits for the gate. Answer again once it is merged, or, if you closed its pull request, once you delete its branch." };
for (const entry of document.querySelectorAll("[data-entry]")) {
  const box = entry.querySelector("[data-change]"), said = entry.querySelector("[data-said]"), confirm = box.querySelector("button");
  let shown = null;
  const ask = async (body) => {
    said.textContent = "Working...";
    const res = await fetch("/answer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const r = res ? await res.json().catch(() => ({})) : {};
    said.textContent = r.ok ? "" : SAY[r.reason] || "Refused (" + (r.reason || (res ? res.status : "no connection")) + ").";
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
    const a = document.createElement("a"); a.href = r.pr; a.textContent = "Pull request opened"; a.target = "_blank"; a.rel = "noopener noreferrer";
    said.append(a, ". It takes effect when the gate merges it.");
  });
}`;
