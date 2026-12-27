// J-130, J-191 (ADR-0044): the constraints every product must keep, made from the text of the requirements and the ADRs.
// It reads no file, so the console can carry it; constraints.ts reads the files. Tests: tests/J-130, tests/J-191.
import { bindsProducts } from "../enterprise/mandate-text.ts";
import { adrFixes } from "./gaps.ts";

export interface Constraint { id: string; title: string; text: string }

export const ADR_FILE = /^ADR-([0-9]{4})-.*\.md$/;

export const adrBindsProducts = bindsProducts;

/** The ADRs that bind products, in ID order: ID, title and the decision on their "Fixes:" line. */
export function adrConstraints(adrs: readonly { file: string; text: string }[]): Constraint[] {
  const out: Constraint[] = [];
  for (const a of adrs) {
    const m = ADR_FILE.exec(a.file);
    if (!m || !adrBindsProducts(a.text)) continue;
    const id = `ADR-${m[1]}`;
    const title = new RegExp(`^# ${id}:\\s*(.+?)\\s*$`, "m").exec(a.text)?.[1] ?? id;
    out.push({ id, title, text: adrFixes(a.text) ?? "" });
  }
  return out.sort((x, y) => x.id.localeCompare(y.id));
}

/** What a constraint takes from a requirement.json. */
export interface RequirementText { id: string; title: string; status: string; statement: string }

/** The in-force enterprise requirements, as constraints. */
export function requirementConstraints(requirements: readonly RequirementText[]): Constraint[] {
  return requirements.filter((r) => r.status === "in-force").map((r) => ({ id: r.id, title: r.title, text: r.statement }));
}

/** One line per constraint: "<id> <title>: <text>". */
export function constraintLines(constraints: readonly Constraint[]): string[] {
  return constraints.map((c) => `${c.id} ${c.title}: ${c.text}`);
}

/** The prompt block that carries the constraints, as marked data. */
export function constraintsBlock(constraints: readonly Constraint[]): { label: string; content: string } {
  return { label: "the constraints every product must keep (enterprise requirements and ADRs that bind products)", content: constraintLines(constraints).join("\n") };
}
