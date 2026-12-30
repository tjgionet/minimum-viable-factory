// J-239 (ADR-0058): the map in an outcome's file: what can change and what controls it, each place where the rules meet with
// what the owner decided, and what was tried. Pure, so the console, the gate and the planner check the same thing.
// Tests: tests/J-239.
//   ## Map
//   - <thing>: <the rules that control it>
//   ## Settled
//   - <a conflict, a gap or a side effect>. Decided: <what the owner decided>
//   Trial: <what the owner tried, or why nothing had to be>

/** Approved before ADR-0058. Their next versions are mapped. */
const BEFORE: ReadonlySet<string> = new Set([
  "pong-game", "pong-game-v2", "pong-game-v3", "tic-tac-toe", ...[2, 3, 4, 5, 6, 7, 8].map((n) => `tic-tac-toe-v${n}`),
].map((n) => `outcomes/${n}.md`));

export interface OutcomeMap { things: { name: string; controls: string }[]; entries: { found: string; decided?: string }[]; trial?: string }

function section(text: string, title: string): string[] | undefined {
  const lines = text.split(/\r?\n/), at = lines.findIndex((l) => new RegExp(`^## ${title}\\s*$`, "i").test(l));
  if (at < 0) return undefined;
  const rest = lines.slice(at + 1), end = rest.findIndex((l) => /^#{1,2} /.test(l));
  return end < 0 ? rest : rest.slice(0, end);
}
const items = (lines: readonly string[] | undefined) => (lines ?? []).flatMap((l) => /^\s*[-*]\s+(.*\S)\s*$/.exec(l)?.[1] ?? []);

export function readMap(text: string): OutcomeMap {
  const settled = section(text, "Settled");
  const trial = settled?.map((l) => /^\s*(?:[-*]\s+)?Trial:\s*(.*\S)\s*$/i.exec(l)?.[1]).find((t) => t !== undefined);
  return {
    things: items(section(text, "Map")).map((l) => { const at = l.indexOf(":"); return at < 0 ? { name: l, controls: "" } : { name: l.slice(0, at).trim(), controls: l.slice(at + 1).trim() }; }),
    entries: items(settled).filter((l) => !/^Trial:/i.test(l)).map((l) => {
      const m = /^(.*?)\s*\bDecided:\s*(.*)$/.exec(l), decided = m?.[2]!.trim();
      return { found: m?.[1] ?? l, ...(decided ? { decided } : {}) };
    }),
    ...(trial === undefined ? {} : { trial }),
  };
}

/** Why an outcome may not be approved or planned yet, or undefined. */
export function mapProblem(file: string, text: string): string | undefined {
  if (BEFORE.has(file)) return undefined;
  const m = readMap(text);
  if (m.things.length === 0) return 'it has no map: a "## Map" list of each thing that can change and the rules that control it';
  const bare = m.things.find((t) => t.name === "" || t.controls === "");
  if (bare !== undefined) return `"${bare.name}" is in the map, which does not say what controls it`;
  if (section(text, "Settled") === undefined) return 'it has no "## Settled" list of the conflicts, gaps and side effects found, each with what the owner decided';
  if (m.entries.length === 0) return 'its "## Settled" list is empty: if nothing was found, it says what was checked';
  const open = m.entries.find((e) => e.decided === undefined);
  if (open !== undefined) return `"${open.found.slice(0, 200)}" is not settled by the owner`;
  if (m.trial === undefined) return 'it has no "Trial:" line that says what the owner tried, or why nothing had to be tried';
  return undefined;
}

/** The entries of the map that share a thing with these words (ADR-0058 point 5). */
export function touches(text: string, words: string): string[] {
  const m = readMap(text), has = (s: string, name: string) => s.toLowerCase().includes(name.toLowerCase());
  const named = m.things.filter((t) => t.name !== "" && has(words, t.name));
  const about = (s: string) => named.some((t) => has(s, t.name));
  return [
    ...m.things.filter((t) => named.includes(t) || about(t.controls)).map((t) => `${t.name}: ${t.controls}`),
    ...m.entries.filter((e) => about(`${e.found} ${e.decided ?? ""}`)).map((e) => `${e.found}${e.decided === undefined ? "" : ` Decided: ${e.decided}`}`),
  ];
}
