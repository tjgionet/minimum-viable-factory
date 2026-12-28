// J-213 (ADR-0046 point 2): what the consistency reviewer is shown of a change and the repository, within limits, and
// what was left out, by name. Nothing is cut in silence. Tests: tests/J-213.

/** Characters, and for `decisions` how many are shown. */
export const CONTEXT_CAPS = Object.freeze({ diff: 120_000, document: 40_000, decision: 20_000, decisions: 12 });

export interface Block { label: string; content: string }
export interface Decision { id: string; path: string; text: string }

const ID = /\b(?:J-[0-9]+|(?:ADR|PRD|ER)-[0-9]+)\b/;
/** A table row that starts with an ID, linked or not. */
const rowId = (line: string) => /^\|\s*\[?((?:J|ADR|PRD|ER)-[0-9]+)\b/.exec(line)?.[1];

/** The files of git's diff that fit, whole and in order, and the paths of the others. */
function wholeFiles(diff: string): { text: string; leftOut: string[] } {
  if (diff.length <= CONTEXT_CAPS.diff) return { text: diff, leftOut: [] };
  let text = "";
  const leftOut: string[] = [];
  for (const part of diff.split(/^(?=diff --git )/m)) {
    if (text.length + part.length <= CONTEXT_CAPS.diff) text += part;
    else leftOut.push(/^diff --git .* b\/(.+)$/m.exec(part)?.[1] ?? "a part with no path");
  }
  return { text, leftOut };
}

/** graph.md within its limit: all but its rows, then the rows the change names, then the others while they fit. */
function graphRows(graph: string, named: ReadonlySet<string>): { text: string; leftOut: string[] } {
  if (graph.length <= CONTEXT_CAPS.document) return { text: graph, leftOut: [] };
  const lines = graph.split("\n");
  const keep = new Set<number>();
  let size = 0;
  const add = (i: number) => {
    if (size + lines[i]!.length + 1 > CONTEXT_CAPS.document) return;
    keep.add(i);
    size += lines[i]!.length + 1;
  };
  const ids = lines.map(rowId);
  const each = (want: (id: string | undefined) => boolean) => ids.forEach((id, i) => { if (want(id)) add(i); });
  each((id) => id === undefined);
  each((id) => id !== undefined && named.has(id));
  each((id) => id !== undefined && !named.has(id));
  return {
    text: lines.filter((_, i) => keep.has(i)).join("\n"),
    leftOut: lines.flatMap((_, i) => (keep.has(i) ? [] : [ids[i] ?? `line ${i + 1}`])),
  };
}

export function reviewContext(o: { diff: string; agents?: string; graph?: string; decisions: readonly Decision[] }): { blocks: Block[]; leftOut: string[] } {
  const blocks: Block[] = [], leftOut: string[] = [];
  const diff = wholeFiles(o.diff);
  blocks.push({ label: "the pull request's diff", content: diff.text });
  if (diff.leftOut.length > 0) leftOut.push(`the diff, whole files: ${diff.leftOut.join(", ")}`);

  if (o.agents) {
    blocks.push({ label: "AGENTS.md", content: o.agents.slice(0, CONTEXT_CAPS.document) });
    if (o.agents.length > CONTEXT_CAPS.document) leftOut.push(`AGENTS.md, after its first ${CONTEXT_CAPS.document} characters`);
  }
  if (o.graph) {
    const graph = graphRows(o.graph, new Set(o.diff.match(new RegExp(ID, "g")) ?? []));
    blocks.push({ label: "graph.md", content: graph.text });
    if (graph.leftOut.length > 0) leftOut.push(`graph.md, rows: ${graph.leftOut.join(", ")}`);
  }

  for (const d of o.decisions.slice(0, CONTEXT_CAPS.decisions)) {
    blocks.push({ label: d.path, content: d.text.slice(0, CONTEXT_CAPS.decision) });
    if (d.text.length > CONTEXT_CAPS.decision) leftOut.push(`${d.id}, after its first ${CONTEXT_CAPS.decision} characters`);
  }
  const more = o.decisions.slice(CONTEXT_CAPS.decisions).map((d) => d.id);
  if (more.length > 0) leftOut.push(`decisions the change names: ${more.join(", ")}`);

  if (leftOut.length > 0) blocks.push({ label: "what was left out of the above, for its length", content: leftOut.join("\n") });
  return { blocks, leftOut };
}
