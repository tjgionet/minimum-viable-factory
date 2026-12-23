// J-130 (ADR-0044; kit SPEC section 2 and E14): the constraints every product must keep, computed by code.
// They are the in-force enterprise requirements (enterprise/*/requirement.json) and the ADRs with a line
// "Binds: products". The product owner and the criteria reviewer get them as one block in their prompt; a criterion
// that breaks one is challenged by the reviewer, naming the constraint's ID (src/reviewer/challenges.ts holds the job).
// Tests: tests/J-130/constraints.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readRequirements, type RequirementFile } from "../enterprise/requirements.ts";
import { adrFixes } from "./gaps.ts";

export interface Constraint { id: string; title: string; text: string }

const ADR_FILE = /^ADR-([0-9]{4})-.*\.md$/;

/** True when the ADR has its own line "Binds: products". */
export function adrBindsProducts(text: string): boolean {
  return /^Binds:\s*products\s*$/im.test(text);
}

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

/** The in-force enterprise requirements, as constraints. */
export function requirementConstraints(requirements: readonly RequirementFile[]): Constraint[] {
  return requirements.filter((r) => r.status === "in-force").map((r) => ({ id: r.id, title: r.title, text: r.statement }));
}

/** The factory's constraints, read under its root: its in-force requirements, then the ADRs that bind products. */
export function factoryConstraints(root: URL): Constraint[] {
  const adrDir = new URL("adr/", root);
  const adrs = readdirSync(adrDir).filter((f) => ADR_FILE.test(f)).map((file) => ({ file, text: readFileSync(new URL(file, adrDir), "utf8") }));
  return [...requirementConstraints(readRequirements(fileURLToPath(new URL("enterprise/", root)))), ...adrConstraints(adrs)];
}

/** One line per constraint: "<id> <title>: <text>". */
export function constraintLines(constraints: readonly Constraint[]): string[] {
  return constraints.map((c) => `${c.id} ${c.title}: ${c.text}`);
}

/** The prompt block that carries the constraints, as marked data. */
export function constraintsBlock(constraints: readonly Constraint[]): { label: string; content: string } {
  return { label: "the constraints every product must keep (enterprise requirements and ADRs that bind products)", content: constraintLines(constraints).join("\n") };
}
