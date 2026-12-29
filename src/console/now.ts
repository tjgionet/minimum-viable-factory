// J-229: the band at the top of each view. It says in one line whether the owner has anything to do, and offers the one thing
// to do next. Code decides it from what the page has read already. Tests: tests/J-229.
import type { Entry, Mailbox } from "./mailbox.ts";
import type { Results } from "./result.ts";
import type { FactoryStatus } from "./status.ts";

export type Tone = "need" | "stop" | "go" | "done" | "quiet";
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** The project as a person says it: its repository's own name. */
export const shortName = (repository: string): string => { const n = repository.split("/")[1] ?? repository; return n.charAt(0).toUpperCase() + n.slice(1); };
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Who a text is from. A model's words are a suggestion and can be wrong; what code worked out from tests and records is a fact.
 * The two never look alike: a dashed round mark for the model, a solid square one for code.
 */
export const by = (who: "ai" | "code"): string => `<span class="by" data-by="${who}">${who === "ai" ? "AI wrote this" : "Checked by code"}</span>`;
/** The factory's own rule, in the marks the pages use. */
export const LEGEND = `<p class="legend"><span class="by" data-by="ai">AI suggests</span> <span class="by" data-by="code">Code checks</span> <span class="by" data-by="you">You decide</span></p>`;

/** Nothing waits for a follow-up; work waits for every other entry. */
export const canWait = (e: Pick<Entry, "kind">): boolean => e.kind === "follow-up";

/** Whose question it is (ADR-0049 point 8): what the product does is the outcome owner's; money, runs and mandates the manager's. */
export const forOutcomeOwner = (e: Pick<Entry, "kind">): boolean => e.kind === "replacement";

interface Now { tone: Tone; title: string; says: string; bar?: { of: number; done: number }; does?: { href: string; text: string; away?: boolean }[] }

function band(n: Now): string {
  return `<section id="now" data-tone="${n.tone}"><h2>${escape(n.title)}</h2><p>${escape(n.says)}</p>` +
    (n.bar === undefined || n.bar.of === 0 ? "" : `<progress max="${n.bar.of}" value="${n.bar.done}">${n.bar.done} of ${n.bar.of}</progress>`) +
    (n.does === undefined || n.does.length === 0 ? "" : `<div class="do">${n.does.map((d) => `<a href="${escape(d.href)}"${d.away ? ' target="_blank" rel="noopener noreferrer"' : ""}>${escape(d.text)}</a>`).join("")}</div>`) + `</section>` + LEGEND;
}

/** The outcome owner's: how far the product is, and what to do about it. status is null when it could not be read. */
export function ownerNow(o: { repository: string; status: FactoryStatus | null; results: Results | null; /** undefined when that is not known. */ mailbox: Mailbox | undefined }): string {
  const name = shortName(o.repository);
  if (o.status === null) return band({ tone: "quiet", title: `${name} could not be read`, says: "Nothing is wrong with it as far as anyone knows. Load the page again in a minute." });
  const mine = <T extends { project: string }>(l: readonly T[]) => l.filter((e) => e.project.toLowerCase() === o.repository.toLowerCase());
  const held = o.mailbox === undefined ? [] : mine(o.mailbox.entries).filter((e) => !canWait(e)), waits = held.length, here = held.some(forOutcomeOwner);
  const stopped = o.mailbox?.controls !== undefined && mine(o.mailbox.controls).some((c) => c.answers.includes("start"));
  const of = o.status.jobs.length, done = o.status.jobs.filter((j) => j.proven).length, bar = { of, done };
  const preview = o.results?.outcomes.map((x) => x.result?.preview ?? null).filter((p): p is string => p !== null).at(-1);
  const open = preview === undefined ? [] : [{ href: preview, text: `Open ${name}`, away: true }];
  const answers = `/?${new URLSearchParams({ view: "manager", project: o.repository })}#mailbox`;
  const parts = of === 0 ? "" : `${done} of ${count(of, "part")} built and proven.`;
  if (waits > 0) return band({ tone: "need", title: `${name} needs you`, says: `${count(waits, "decision")} ${waits === 1 ? "is" : "are"} holding up its work. ${parts}`.trim(), bar, does: [{ href: here ? "#yours" : answers, text: waits === 1 ? "Answer it" : "Answer them" }, ...open] });
  if (of === 0) return band({ tone: "quiet", title: `${name} has nothing to build yet`, says: "Say what it should do. The factory plans it, builds it and tests it.", does: [{ href: "#chat", text: "Say what you want" }] });
  if (done < of && stopped) return band({ tone: "need", title: `${name} is stopped`, says: `You stopped its automatic runs. ${parts}`, bar, does: [{ href: answers.replace("#mailbox", "#runs"), text: "Start them again" }, ...open] });
  if (done < of) return band({ tone: "go", title: `${name} is being built`, says: `${parts} You have nothing to do.`, bar, does: open });
  return band({ tone: "done", title: `${name} is done`, says: `Everything you asked for is built and proven: ${count(of, "part")}.`, does: [...open, { href: "#chat", text: "Ask for a change" }] });
}

/** The factory manager's: how many decisions work waits for, in every project. */
export function managerNow(m: Mailbox | undefined): string {
  if (m === undefined) return band({ tone: "quiet", title: "What needs you could not be read", says: "Load the page again in a minute." });
  const owners = m.entries.filter(forOutcomeOwner), now = m.entries.filter((e) => !canWait(e) && !forOutcomeOwner(e)), later = m.entries.length - now.length - owners.length;
  const rest = later === 0 ? "" : ` ${count(later, "suggestion")} can wait.`;
  const names = [...new Set(now.map((e) => shortName(e.project)))].join(" and ");
  if (now.length > 0) return band({ tone: "need", title: `${count(now.length, "decision")} ${now.length === 1 ? "needs" : "need"} you`, says: `Work on ${names} waits for ${now.length === 1 ? "it" : "them"}.${rest}`, does: [{ href: "#mailbox", text: now.length === 1 ? "Decide" : "Start with the first" }] });
  if (owners.length > 0) {
    const of = [...new Set(owners.map((e) => e.project))];
    return band({ tone: "need", title: `${count(owners.length, "question")} for the outcome owner`, says: `Nothing here needs you, but ${of.map(shortName).join(" and ")} waits for a yes to a new rule.${rest}`, does: of.map((p) => ({ href: `/?${new URLSearchParams({ view: "owner", project: p })}#yours`, text: `Answer for ${shortName(p)}` })) });
  }
  if (m.unread.length > 0) return band({ tone: "quiet", title: "Not everything could be read", says: `${m.unread.map(shortName).join(" and ")} could not be read. Nothing else needs you.${rest}` });
  return band({ tone: "done", title: "Nothing needs you", says: `No work is waiting for a decision.${rest}`, ...(later === 0 ? {} : { does: [{ href: "#later", text: "See the suggestions" }] }) });
}
