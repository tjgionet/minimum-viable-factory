// The outcome file format (PRD-001, J-101): a "# Title", a "Personas:" line, and a "## Done when" list. Pure, with no
// git or file access, so the console's pusher can check a draft with the same rules readOutcomes applies.
// Tests: tests/J-101/outcomes.test.ts, tests/J-703/pusher.test.ts.

export interface Outcome {
  id: string;
  file: string;
  commit: string;
  title: string;
  personas: string[];
  doneWhen: string[];
}

/** Parses one outcome file's text. Throws, naming the file and what is missing. */
export function parseOutcome(file: string, commit: string, text: string): Outcome {
  const fail = (why: string): never => { throw new Error(`${file}: ${why}`); };
  const lines = text.split(/\r?\n/);
  const title = lines.find((l) => /^# \S/.test(l))?.slice(2).trim() ?? fail("no \"# Title\" line");
  const personasLine = lines.find((l) => /^Personas:/i.test(l)) ?? fail("no \"Personas:\" line");
  const personas = personasLine.replace(/^Personas:/i, "").split(",").map((p) => p.trim()).filter((p) => p !== "");
  if (personas.length === 0) fail("the Personas: line names no persona");
  const start = lines.findIndex((l) => /^## Done when\s*$/i.test(l));
  if (start < 0) fail("no \"## Done when\" section");
  const doneWhen: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (/^#{1,2} /.test(l)) break;
    const item = /^\s*[-*]\s+(.*\S)\s*$/.exec(l);
    if (item) doneWhen.push(item[1]!);
  }
  if (doneWhen.length === 0) fail("the \"## Done when\" section lists nothing");
  const name = file.slice("outcomes/".length, -".md".length);
  return { id: `outcome-${name}`, file, commit, title, personas, doneWhen };
}
