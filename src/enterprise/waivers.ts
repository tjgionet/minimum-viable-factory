// J-166 (ADR-0016 point 3, ADR-0045 point 7; kit 0.20.0 SPEC section 6): the owner waives one mandate for one product
// until a date, in enterprise/waivers.json, which only a person may change. Tests: tests/J-166.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readArchitectureMandates } from "./architecture.ts";
import { requirementOwner } from "./mandate-text.ts";
import { parseWaivers, type MandateWaiver } from "./waiver-text.ts";
export * from "./waiver-text.ts";

/** Who may waive each mandate: a requirement's own owner; "owner" for an ADR that binds products. */
export function mandateOwners(enterpriseDir: string, adrDir: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const folder of readdirSync(enterpriseDir).sort()) {
    const file = join(enterpriseDir, folder, "requirement.json");
    if (!existsSync(file)) continue;
    const r = requirementOwner(folder, readFileSync(file, "utf8"));
    out.set(r.id, r.owner);
  }
  for (const m of readArchitectureMandates(adrDir)) out.set(m.id, "owner");
  return out;
}

/** The waivers in the file, expired ones too; none when there is no file. One that is not whole throws, naming its mandate. */
export function readWaivers(file: string, owners: ReadonlyMap<string, string>): MandateWaiver[] {
  return existsSync(file) ? parseWaivers(readFileSync(file, "utf8"), owners) : [];
}
