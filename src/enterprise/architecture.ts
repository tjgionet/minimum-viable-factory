// J-165 (ADR-0045 points 5 to 7): the architecture decisions that bind products, as mandates checked on each product's
// main. A binding ADR ("Binds: products") lists under "## On products" the criteria a product's files can show, each
// with its check, and concepts for the rest. Tests: tests/J-165.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAdrMandate } from "../consistency/adr-mandates.ts";
import { adrBindsProducts } from "../planning/constraints.ts";
import { parseOnProducts } from "./mandate-text.ts";
import { MANDATE_CHECKS, type EnterpriseMandate } from "./mandates.ts";

const KNOWN: ReadonlySet<string> = new Set(Object.keys(MANDATE_CHECKS));

/** The binding ADRs under dir, in ID order; one that cannot be read throws, naming it. */
export function readArchitectureMandates(dir: string): EnterpriseMandate[] {
  const out: EnterpriseMandate[] = [];
  for (const file of readdirSync(dir).sort()) {
    const id = /^(ADR-[0-9]{4})-.*\.md$/.exec(file)?.[1];
    if (!id) continue;
    const text = readFileSync(join(dir, file), "utf8");
    if (adrBindsProducts(text)) out.push(parseOnProducts(id, text, { taken: parseAdrMandate(id, text).criteria.map((c) => c.id), known: KNOWN }));
  }
  return out;
}
