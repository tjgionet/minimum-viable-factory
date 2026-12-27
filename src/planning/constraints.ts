// J-130 (ADR-0044; kit SPEC section 2 and E14): the constraints every product must keep, computed by code.
// They are the in-force enterprise requirements (enterprise/*/requirement.json) and the ADRs with a line
// "Binds: products". The product owner and the criteria reviewer get them as one block in their prompt; a criterion
// that breaks one is challenged by the reviewer, naming the constraint's ID (src/reviewer/challenges.ts holds the job).
// Tests: tests/J-130/constraints.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readRequirements } from "../enterprise/requirements.ts";
import { ADR_FILE, adrConstraints, requirementConstraints, type Constraint } from "./constraint-text.ts";
export { adrBindsProducts, adrConstraints, constraintLines, constraintsBlock, requirementConstraints, type Constraint } from "./constraint-text.ts";

/** The factory's constraints, read under its root: its in-force requirements, then the ADRs that bind products. */
export function factoryConstraints(root: URL): Constraint[] {
  const adrDir = new URL("adr/", root);
  const adrs = readdirSync(adrDir).filter((f) => ADR_FILE.test(f)).map((file) => ({ file, text: readFileSync(new URL(file, adrDir), "utf8") }));
  return [...requirementConstraints(readRequirements(fileURLToPath(new URL("enterprise/", root)))), ...adrConstraints(adrs)];
}
