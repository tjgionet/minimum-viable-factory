// J-247 (ADR-0058): what an outcome promises, found with the owner before any test is written, and what the product starts from.
// Pure, so the console, the gate, the planner and the coordinator check the same thing. Tests: tests/J-247.
//   ## Promises
//   Starts from: <one of STARTS below, then what the owner said>

/** Approved before ADR-0058. Their next versions say what they promise. */
const BEFORE: ReadonlySet<string> = new Set([
  ...["", "-v2", "-v3", "-v4"].map((v) => `outcomes/pong-game${v}.md`), ...["", ...[2, 3, 4, 5, 6, 7, 8].map((n) => `-v${n}`)].map((v) => `outcomes/tic-tac-toe${v}.md`),
]);

export type Start = "liked" | "tests-first" | "as-it-is";
const STARTS: readonly { start: Start; words: string; needs: string }[] = [
  { start: "liked", words: "a version the owner liked", needs: "which version, and when they said so" },
  { start: "tests-first", words: "tests first", needs: "what a mistake would cost, and what the owner tried" },
  { start: "as-it-is", words: "the product as it is", needs: "what the owner tried, or why nothing had to be tried" },
];

/** The lines of the "## Promises" section, or undefined if there is none. */
export function promisesSection(text: string): string[] | undefined {
  const lines = text.split(/\r?\n/), at = lines.findIndex((l) => /^## Promises\s*$/i.test(l));
  if (at < 0) return undefined;
  const rest = lines.slice(at + 1), end = rest.findIndex((l) => /^#{1,2} /.test(l));
  return end < 0 ? rest : rest.slice(0, end);
}

function readStart(text: string): { start?: Start; problem?: string } {
  const said = (promisesSection(text) ?? []).map((l) => /^\s*(?:[-*]\s+)?Starts from:\s*(.*?)\s*$/i.exec(l)?.[1]).find((s) => s !== undefined) ?? "";
  const s = STARTS.find((x) => said.toLowerCase().startsWith(x.words));
  if (s === undefined) return { problem: `its "## Promises" list has no line "Starts from:" with one of ${STARTS.map((x) => `"${x.words}: <${x.needs}>"`).join(", ")}` };
  return /^:\s*\S/.test(said.slice(s.words.length)) ? { start: s.start } : { problem: `"Starts from: ${s.words}" does not say ${s.needs}` };
}

/** What the product starts from, or undefined if the outcome does not say. */
export const startOf = (text: string): Start | undefined => readStart(text).start;
/** Why an outcome does not say what the product starts from, or undefined. */
export const startProblem = (file: string, text: string): string | undefined => (BEFORE.has(file) ? undefined : readStart(text).problem);

/** Why an outcome's promises are not ready to be approved or planned, or undefined. */
export const promisesProblem = (file: string, text: string): string | undefined => startProblem(file, text);
