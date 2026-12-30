// J-141 (ADR-0045, ADR-0046 point 1): the factory's documents agree with themselves and with the kit. Pure: callers
// read the files. Tests: tests/J-141.

import { adrMandateFindings } from "./adr-mandates.ts";

/** The machines-that-learn kit version the factory follows. */
export const KIT_VERSION = "0.22.0"; // except kinds of proof (ADR-0050 point 6)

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

// J-144 (ADR-0046 point 1): citations, jobs, and one entry point over the whole repository.

/** ADRs deleted and replaced: the ID, and the ADR that replaced it (the only place it may still be cited). */
export const RETIRED_ADRS: ReadonlyMap<string, string> = new Map([["ADR-0028", "ADR-0041"]]);

/** Every "ADR-nnnn" and "ER-nnn" a text cites exists; a retired ADR is cited only by the ADR that replaced it. */
export function citationFindings(texts: readonly { file: string; text: string }[],
  known: { adrs: ReadonlySet<string>; ers: ReadonlySet<string>; retired: ReadonlyMap<string, string> }): string[] {
  const out: string[] = [];
  for (const t of texts) {
    const self = /(ADR-[0-9]{4})-/.exec(t.file.split("/").pop() ?? "")?.[1];
    for (const id of new Set(t.text.match(/\bADR-[0-9]{4}\b/g) ?? [])) {
      if (known.adrs.has(id)) continue;
      const by = known.retired.get(id);
      if (by === undefined) out.push(`${t.file} cites ${id}, which is not in adr/`);
      else if (self !== by && t.file !== "src/consistency/repo.ts") out.push(`${t.file} cites ${id}, which is retired: cite ${by}`);
    }
    for (const id of new Set(t.text.match(/\bER-[0-9]{3}\b/g) ?? [])) {
      if (!known.ers.has(id)) out.push(`${t.file} cites ${id}, which is neither in enterprise/ nor a draft in a PRD`);
    }
  }
  return out;
}

/** graph.md's job rows and the PRDs' "### J-n" sections agree. */
export function jobsFindings(graph: string, prds: readonly { file: string; text: string }[]): string[] {
  const out: string[] = [];
  const rows = new Set(table(graph, "Jobs").map((r) => r[0] ?? "").filter((x) => /^J-[0-9]+$/.test(x)));
  const sections = new Map<string, string>();
  for (const p of prds) for (const m of p.text.matchAll(/^###\s+(J-[0-9]+)\b/gm)) sections.set(m[1]!, p.file);
  for (const id of rows) if (!sections.has(id)) out.push(`${id} has a row in graph.md but no section in prd/`);
  for (const [id, file] of sections) if (!rows.has(id)) out.push(`${id} has a section in ${file} but no row in graph.md`);
  return out;
}

/** J-262 (H2): an ADR that says where it departs from the kit, and that README's list of deviations does not link. */
export function deviationFindings(readme: string, adrs: readonly { file: string; text: string }[]): string[] {
  const listed = table(readme, "Deviations from the kit").join("\n");
  const departs = (text: string) => {
    const section = /^## Where this departs from the kit\n+([^\n]*)/m.exec(text)?.[1];
    return section === undefined ? /\bdeparts from the kit\b/i.test(text) : !/^(?:It does not|Nowhere)\b/.test(section);
  };
  return adrs.filter((a) => departs(a.text) && !listed.includes(`](adr/${a.file})`)).map((a) => `${a.file.slice(0, 8)} departs from the kit, and README.md's "Deviations from the kit" does not list it`);
}

/** Every check of J-141 and J-144 over the factory, from a reader of repository files and a lister of a folder. */
export function repoFindings(read: (path: string) => string, list: (dir: string) => string[]): string[] {
  const adrFiles = list("adr/").filter((p) => /^adr\/ADR-[0-9]{4}-.*\.md$/.test(p));
  const adrs = adrFiles.map((p) => ({ file: p.slice(4), text: read(p) }));
  const prds = list("prd/").filter((p) => p.endsWith(".md")).map((p) => ({ file: p, text: read(p) }));
  const ers = new Set<string>(list("enterprise/").map((p) => /^enterprise\/(ER-[0-9]{3})\//.exec(p)?.[1]).filter((x): x is string => x !== undefined));
  for (const p of prds) for (const m of p.text.matchAll(/^###\s+(ER-[0-9]{3})\b/gm)) ers.add(m[1]!);
  const graph = read("graph.md");
  const texts = [
    ...adrFiles.map((p) => ({ file: p, text: read(p) })), ...prds,
    { file: "graph.md", text: graph }, { file: "AGENTS.md", text: read("AGENTS.md") }, { file: "README.md", text: read("README.md") },
    ...list("src/").filter((p) => p.endsWith(".ts")).map((p) => ({ file: p, text: read(p) })),
    ...list(".github/workflows/").filter((p) => p.endsWith(".yml")).map((p) => ({ file: p, text: read(p) })),
  ];
  return [
    ...decisionsFindings(graph, adrs),
    ...requiresFindings(graph),
    ...kitVersionFindings([{ file: "AGENTS.md", text: read("AGENTS.md") }, { file: "README.md", text: read("README.md") }]),
    ...citationFindings(texts, { adrs: new Set(adrs.map((a) => a.file.slice(0, 8))), ers, retired: RETIRED_ADRS }),
    ...jobsFindings(graph, prds),
    ...deviationFindings(read("README.md"), adrs),
    // J-143: every ADR is written as criteria with tests, and concepts.
    ...adrMandateFindings(adrs.map((a) => ({ id: a.file.slice(0, 8), text: a.text })), (p) => {
      const files = list("tests/");
      return p.endsWith("/") ? files.some((f) => f.startsWith(p)) : files.includes(p);
    }, (p) => (list("tests/").includes(p) ? read(p) : undefined)), // J-159: the test name is checked in its file
  ];
}
