// J-141 (ADR-0045, ADR-0046 point 1): the factory's documents agree with themselves and with the kit. Pure: callers
// read the files. Tests: tests/J-141.

/** The machines-that-learn kit version the factory follows. */
export const KIT_VERSION = "0.15.0";

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

function table(text: string, heading: string): string[][] {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.trim() === `## ${heading}`);
  if (at < 0) return [];
  let i = at + 1;
  while (i < lines.length && !lines[i]!.trim().startsWith("|")) i++;
  const rows: string[][] = [];
  for (let j = i + 2; j < lines.length && lines[j]!.trim().startsWith("|"); j++) rows.push(cells(lines[j]!));
  return rows;
}

/** An ADR file with no row, a row with no file, and a row whose link, title or status differs from the file. */
export function decisionsFindings(graph: string, adrs: readonly { file: string; text: string }[]): string[] {
  const out: string[] = [];
  const files = new Map<string, { file: string; title: string; status: string }>();
  for (const a of adrs) {
    const h = /^#\s+(ADR-[0-9]{4}):\s*(.+?)\s*$/m.exec(a.text);
    if (!h) { out.push(`${a.file} has no "# ADR-n: title" heading`); continue; }
    const status = /^Status:\s*(\w+)/m.exec(a.text)?.[1] ?? "";
    files.set(h[1]!, { file: a.file, title: h[2]!, status });
  }
  const seen = new Set<string>();
  for (const r of table(graph, "Decisions")) {
    const link = /^\[(ADR-[0-9]{4})\]\(adr\/([^)]+)\)$/.exec(r[0] ?? "");
    if (!link) { out.push(`a Decisions row is not "[ADR-n](adr/<file>)": ${r[0]}`); continue; }
    const id = link[1]!;
    seen.add(id);
    const f = files.get(id);
    if (!f) { out.push(`${id} has a row but no file in adr/`); continue; }
    if (link[2] !== f.file) out.push(`${id}'s row links ${link[2]}, but the file is ${f.file}`);
    if ((r[1] ?? "") !== f.title) out.push(`${id}'s row title "${r[1]}" is not the file's title "${f.title}"`);
    if ((r[2] ?? "") !== f.status) out.push(`${id}'s row status "${r[2]}" is not the file's "${f.status}"`);
  }
  for (const id of files.keys()) if (!seen.has(id)) out.push(`${id} is in adr/ but has no row in the Decisions table`);
  return out;
}

/** A Jobs row whose Requires is not a list of job IDs in the table, and any cycle of requires. */
export function requiresFindings(graph: string): string[] {
  const out: string[] = [];
  const rows = table(graph, "Jobs");
  const ids = new Set(rows.map((r) => r[0] ?? ""));
  const edges = new Map<string, string[]>();
  for (const r of rows) {
    const id = r[0] ?? "", req = (r[2] ?? "").trim();
    const list = req === "" ? [] : req.split(",").map((x) => x.trim());
    if (!list.every((x) => /^J-[0-9]{1,6}$/.test(x))) { out.push(`${id}'s Requires "${req}" is not a list of job IDs`); continue; }
    for (const x of list) if (!ids.has(x)) out.push(`${id} requires ${x}, which is not in the Jobs table`);
    edges.set(id, list.filter((x) => ids.has(x)));
  }
  const state = new Map<string, "on" | "done">();
  const visit = (n: string, path: string[]): void => {
    if (state.get(n) === "done") return;
    if (state.get(n) === "on") { out.push(`requires has a cycle: ${[...path.slice(path.indexOf(n)), n].join(" -> ")}`); return; }
    state.set(n, "on");
    for (const m of edges.get(n) ?? []) visit(m, [...path, n]);
    state.set(n, "done");
  };
  for (const n of edges.keys()) visit(n, []);
  return out;
}

/** Each "kit … version X" or "kit (version X)" citation that is not KIT_VERSION. */
export function kitVersionFindings(texts: readonly { file: string; text: string }[]): string[] {
  const out: string[] = [];
  for (const t of texts) {
    for (const m of t.text.matchAll(/kit\b[^.\n]{0,20}?version\s+([0-9]+\.[0-9]+\.[0-9]+)/g)) {
      if (m[1] !== KIT_VERSION) out.push(`${t.file} cites kit version ${m[1]}; the factory follows ${KIT_VERSION}`);
    }
  }
  return out;
}
