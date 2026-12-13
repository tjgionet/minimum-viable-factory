// A deliberately small reader for GitHub Actions workflow files. It understands only the shapes the
// consistency checks need: the `on:` key, `permissions:`, the `jobs:` map, and each job's `if:`.
// Anything it cannot read is reported as unreadable, so the checks fail closed rather than guess.

export interface Line {
  indent: number;
  text: string; // with any comment removed and trailing space trimmed
}

/** Remove a YAML comment: a `#` at the start of a line or after whitespace, outside quotes. */
export function stripComment(raw: string): string {
  let quote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(raw[i - 1] ?? ""))) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

export function readLines(source: string): Line[] {
  return source
    .split(/\r?\n/)
    .map((raw) => stripComment(raw))
    .filter((text) => text.trim() !== "")
    .map((text) => ({ indent: text.length - text.trimStart().length, text: text.trim() }));
}

/** The lines nested under the line at `index`, which all have a larger indent. */
export function childrenOf(lines: Line[], index: number): Line[] {
  const parent = lines[index];
  if (!parent) return [];
  const out: Line[] = [];
  for (let i = index + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.indent <= parent.indent) break;
    out.push(line);
  }
  return out;
}

/** Keys (or `- item` entries) at the shallowest indent of a block. */
export function directKeys(block: Line[]): { key: string; value: string; index: number }[] {
  const first = block[0];
  if (!first) return [];
  const indent = first.indent;
  const out: { key: string; value: string; index: number }[] = [];
  block.forEach((line, index) => {
    if (line.indent !== indent) return;
    const item = /^-\s+(.+)$/.exec(line.text);
    if (item?.[1]) {
      out.push({ key: unquote(item[1]), value: "", index });
      return;
    }
    const kv = /^("[^"]*"|'[^']*'|[^:]+):(?:\s+(.*))?$/.exec(line.text);
    if (kv?.[1]) out.push({ key: unquote(kv[1].trim()), value: (kv[2] ?? "").trim(), index });
  });
  return out;
}

export function unquote(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  return t;
}

/** A flow sequence such as `[push, pull_request]`, or a single scalar. */
export function inlineList(value: string): string[] {
  const v = value.trim();
  if (v.startsWith("[") && v.endsWith("]")) {
    return v.slice(1, -1).split(",").map(unquote).filter((x) => x !== "");
  }
  return v === "" ? [] : [unquote(v)];
}
